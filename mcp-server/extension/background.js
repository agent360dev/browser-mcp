/**
 * Agent360 Browser MCP — Background Service Worker
 *
 * Handles Chrome API calls relayed from the offscreen document.
 * Each MCP session (port) gets its own Chrome Tab Group with color coding.
 * Tabs are isolated per session — no cross-session interference.
 */

// ── Session Tab Management ─────────────────────────────────────────────────

const SESSION_COLORS = ['blue', 'green', 'yellow', 'red', 'pink', 'purple', 'cyan', 'orange'];
// #91 (1.35): de farver chrome.tabGroups kender - browser_set_group_label afviser alt andet.
const GRUPPE_FARVER = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'];
// Select-all modifier is platform-dependent: Cmd (meta=4) on macOS, Ctrl (2) elsewhere.
// Get this wrong and the field isn't selected — Backspace no-ops and new text concatenates onto the old.
const SELECT_ALL_MODS = /Mac/i.test(navigator.userAgent) ? 4 : 2;
const sessions = new Map(); // port → { tabIds: Set, groupId: number|null, color: string, label: string }
// FIX-2: promise-cache latch (not a boolean). The old `if(sessionsLoaded) return`
// flipped the flag BEFORE awaiting storage, so a second concurrent caller on a freshly
// woken service worker proceeded against an EMPTY sessions Map. Caching the promise makes
// every concurrent caller await the SAME populated completion. Resets to null on SW
// eviction (module re-init) and on error, so the next wake retries.
let restorePromise = null;

// Restore sessions from storage (service workers lose in-memory state on suspend)
function restoreSessions() {
  if (restorePromise) return restorePromise;
  restorePromise = (async () => {
    const { sessions: saved } = await chrome.storage.local.get({ sessions: {} });
    for (const [port, data] of Object.entries(saved)) {
      // Verify tabs still exist
      const validTabIds = new Set();
      for (const tabId of (data.tabIds || [])) {
        try {
          await chrome.tabs.get(tabId);
          validTabIds.add(tabId);
        } catch {} // tab no longer exists
      }
      if (validTabIds.size > 0) {
        const activeTabId = data.activeTabId && validTabIds.has(data.activeTabId) ? data.activeTabId : null;
        // 1.37 (row 8.1, round 2b): the windows the session opened itself (eget_vindue); only those Chrome still has.
        const egneVinduer = new Set();
        for (const w of (Array.isArray(data.egneVinduer) ? data.egneVinduer : [])) {
          if (!Number.isInteger(w)) continue;
          try { await chrome.windows.get(w); egneVinduer.add(w); } catch {} // window no longer exists
        }
        // Samme kollisionsfejl som i getSession, og derfor samme rettelse: `size + 1`
        // genbruger et nummer der allerede er i brug. Her betyder det at to gendannede
        // sessioner kan komme op med samme navn efter en genstart af service-workeren.
        const brugte = new Set([...sessions.values()].map((x) => x.nummer).filter((n) => typeof n === 'number'));
        let nummer = typeof data.nummer === 'number' ? data.nummer : 1;
        while (brugte.has(nummer)) nummer++;
        sessions.set(Number(port), {
          tabIds: validTabIds,
          activeTabId,
          egneVinduer,
          groupId: data.groupId || null,
          nummer,
          // MAALT 22/8: her stod `data.color || …` og `data.label || …`. Bumpede
          // kollisionsloekken nummeret, fulgte navn og farve IKKE med — de blev
          // gendannet ordret fra lageret. To sessioner kunne saa have hvert sit
          // nummer og stadig begge hedde "Claude 1" i samme farve. Og navnet er
          // praecis dét brugeren ser paa fanegruppen.
          color: SESSION_COLORS[(nummer - 1) % SESSION_COLORS.length],
          klient: klientNavn(data.klient),   // 1.36: lager fra foer 1.36 har intet program - saa «Claude» som foer
          label: `${klientNavn(data.klient)} ${nummer}`,
          pid: typeof data.pid === 'number' ? data.pid : null,
          keepTabs: data.keepTabs === true,   // #95
          beholdt: data.beholdt === true,   // #95 review: en beholdt session maa ikke glemme, at den venter paa sin egen klient
          ...generationFraLager(data),
          ...egetNavnFraLager(data),   // #91 (1.35): kun et navn agenten selv har sat, overskriver standardnavnet
        });
      }
    }
  })().catch(err => { restorePromise = null; throw err; });
  return restorePromise;
}

// ── 1.32 (S4): sessionsgeneration ─────────────────────────────────────────────
// Astra MAALTE (R107): efter at en ny session var oprettet paa samme port med fane 99, lukkede et forsinket
// releaseSession(port) - bestilt af den GAMLE forbindelses lukning - fane 99 og slettede sessionen. Kortet er noeglet paa
// porten, og portnummeret siger ikke, hvilken forbindelse der ejer sessionen. Med partitioner (#20) genbruges porte oftere.
// Derfor: broen (offscreen.js) giver hver forbindelse en generation, som foelger med hver kommando og hver frigivelse.
// Sessionen husker den generation, der ejer den nu (`gen`), og hver fane den generation, der aabnede den (`faneGen`).
// En frigivelse for en anden generation end sessionens roerer kun sin egen generations faner (se releaseSession).
// #91 (1.35): et navn agenten selv har sat med browser_set_group_label, gendannes som det er. Standardnavne foelger fortsat
// nummeret (22/8: ellers kunne to gendannede sessioner hedde «Claude 1» i samme farve).
function egetNavnFraLager(d) {
  if (d?.egetNavn !== true || typeof d.label !== 'string' || !d.label) return {};
  return { label: d.label, egetNavn: true, ...(GRUPPE_FARVER.includes(d.color) ? { color: d.color } : {}) };
}

// 1.36 (Gustav 7/12: «opdaterer tab navnene afhægngi af om claude / codex / kimi / agent»): gruppen hedder efter det program,
// der styrer sessionen. Serveren laeser programmets navn i MCP-haandtrykket (clientInfo.name) og sender et af ordene herunder
// med hver kommando. Kun ord fra listen bliver til et navn, saa et program ikke kan skrive sin egen tekst paa gruppen. Uden
// ordet (en server foer 1.36) hedder gruppen «Claude N» som foer; et ord, denne udvidelse ikke kender (en nyere server), «Agent N».
const KLIENT_NAVNE = ['Claude', 'Codex', 'Kimi', 'Cursor', 'Gemini', 'Agent'];
function klientNavn(k) {
  if (k == null || k === '') return 'Claude';
  return KLIENT_NAVNE.includes(k) ? k : 'Agent';
}
function standardNavn(s) { return `${s.klient || 'Claude'} ${s.nummer}`; }
// R186 udvidet: alle standardnavne er reserverede, ikke kun «Claude N».
const STANDARDFORM = new RegExp(`^(?:${KLIENT_NAVNE.join('|')})\\s*\\d+$`, 'i');

function generationFraLager(d) {
  const faneGen = new Map();
  for (const [t, g] of Object.entries(d?.faneGen || {})) if (typeof g === 'string') faneGen.set(Number(t), g);
  return { gen: typeof d?.gen === 'string' ? d.gen : null, faneGen };
}

function getSession(port, pid, gen = null, keepTabs = undefined, klient = undefined) {
  if (!sessions.has(port)) {
    // ── Hvorfor det laveste LEDIGE nummer, og ikke sessions.size + 1 (MAALT 22/8) ──
    // Med `size + 1` genbruges et nummer der allerede er i brug, saa snart en chat
    // lukker: tre chats hedder 1, 2, 3 · chat 1 lukker · size er nu 2 · naeste chat
    // faar "Claude 3" — som chat 3 stadig hedder. To chats deler navn OG farve, og
    // brugeren kan ikke se hvilken fanegruppe der hoerer til hvad.
    //
    // Det er en TREDJE mekanisme bag "alt hedder Claude 1", uafhaengig af de to andre
    // (to udvidelser om samme socket, og adoption uden live-port-gate). Den her
    // rammer ogsaa naar alt andet er rigtigt — man skal bare lukke en chat.
    //
    // Laveste ledige nummer genbruger frigivne pladser uden at kollidere, saa numrene
    // bliver ved med at vaere smaa og laesbare. Farven foelger nummeret, saa to
    // samtidige sessioner heller ikke kan faa samme farve.
    const brugte = new Set([...sessions.values()].map((s) => s.nummer).filter((n) => typeof n === 'number'));
    let nummer = 1;
    // Havde denne chat en plads foer den slap sin port, og er den stadig ledig, saa faar
    // den sin egen tilbage — se pladsPrPid. Ellers laveste ledige, som foer.
    const husket = typeof pid === 'number' ? pladsPrPid.get(pid) : undefined;
    if (typeof husket === 'number' && !brugte.has(husket)) {
      nummer = husket;
    } else {
      while (brugte.has(nummer)) nummer++;
    }
    husketPlads(pid, nummer);

    sessions.set(port, {
      tabIds: new Set(),
      activeTabId: null,
      egneVinduer: new Set(),   // 1.37 (row 8.1, round 2b): the windows this session opened itself with browser_navigate eget_vindue
      groupId: null,
      nummer,
      color: SESSION_COLORS[(nummer - 1) % SESSION_COLORS.length],
      klient: klientNavn(klient),
      label: `${klientNavn(klient)} ${nummer}`,
      pid: typeof pid === 'number' ? pid : null,
      gen: typeof gen === 'string' ? gen : null,
      keepTabs: keepTabs === true,   // #95: serverens kontakt, stemplet samme sted som pid'en
      faneGen: new Map(),
    });
  }
  const s = sessions.get(port);
  // #95: kontakten foelger hver kommando, saa den kan slaas baade til og fra midt i en sessions levetid (en genstartet
  // server uden variablen skal lukke faner igen, ikke arve et «behold» fra den forrige). KUN naar den er oplyst: de fem
  // nedstroems `getSession(port)`-kald naevner den ikke, og de maa ikke nulstille den - samme grund som for pid'en.
  if (typeof keepTabs === 'boolean') s.keepTabs = keepTabs;
  // Foerste kald fra en genstartet server kan baere pid'en foer sessionen har den.
  if (s.pid == null && typeof pid === 'number') { s.pid = pid; husketPlads(pid, s.nummer); }
  // 1.32 (S4): en kommando fra en ny forbindelse paa porten overtager sessionen (samme chat efter et genskabt offscreen-
  // dokument, eller efter at den slap og fik porten igen). Fanerne beholder den generation, der aabnede dem, saa en sen
  // frigivelse fra den gamle forbindelse stadig kan rydde netop dem - og kun dem.
  if (typeof gen === 'string' && s.gen !== gen) s.gen = gen;
  if (!s.faneGen) s.faneGen = new Map();
  if (!s.egneVinduer) s.egneVinduer = new Set();
  // 1.36: en session, der blev oprettet eller gendannet uden programmets navn, faar det med foerste kommando, der baerer det.
  // Kun et standardnavn skiftes; et navn agenten selv har sat (#91), roeres ikke.
  if (typeof klient === 'string' && klient && klientNavn(klient) !== (s.klient || 'Claude')) {
    s.klient = klientNavn(klient);
    if (!s.egetNavn) { s.label = standardNavn(s); optOpdaterGruppe(s); persistSessions(); }
  }
  return s;
}

// Adopt tabs from a session whose MCP connection is gone (FIX-18: reconnect orphaning).
//
// Sessions are keyed on the MCP port. A clean shutdown sends session_disconnect and the
// tabs are closed. But an UNCLEAN drop (server restart, network blip, laptop sleep) leaves
// the session in storage while the client reconnects on a NEW port — so getSession() hands
// back an empty session. Observed damage: navigate() returns tab X while click() fails on
// tab Y, list_tabs() comes back empty, a fresh about:blank spawns per call, and the session
// label walks Claude 1 → 2 → 3 → 4. Every navigate→click pair breaks.
//
// Fix: before serving an unknown port, hand over the tabs of the largest session whose port
// is no longer in mcpPorts (the live-connection list the offscreen bridge keeps in storage).
// Keeps label/color so the user sees continuity instead of a renumbered session.
async function adoptOrphanedSession(port, pid, gen = null) {
  // Only ever fires for a session that OWNS NOTHING — a session with tabs is left alone.
  if (sessions.has(port) && sessions.get(port).tabIds.size) return null;

  // ── Hvorfor pid'en er afgoerende (regression fundet 16/8) ────────────────────
  // Den oprindelige version adopterede den STOERSTE session uanset hvem den tilhoerte,
  // med den begrundelse at Claude Code spreder kald over flere forbindelser. Men en
  // helt NY chat ejer ogsaa ingenting — saa hver ny chat stjal den aktive chats faner
  // OG dens identitet (linje: sessions.delete(best.port)). Donorens port forsvandt fra
  // kortet, saa dens naeste kald adopterede tilbage. To chats byttede den samme ene
  // session frem og tilbage: alt hed "Claude 1", og kun én ting kunne koere ad gangen.
  //
  // Det aegte behov er smallere: naar EN chats MCP-server genstarter, faar den en ny
  // port og skal genfinde sine egne faner. Den situation kan skelnes praecist, fordi
  // begge porte hoerer til den samme Claude Code-proces. Derfor: adoptér kun fra en
  // session med samme pid. Mangler pid'en (gammel server mod ny udvidelse), adopteres
  // slet ikke — hellere en frisk session end en stjaalet.
  if (typeof pid !== 'number') return null;

  // ── Anden halvdel af gaten (MAALT 21/8) ─────────────────────────────────────
  // Pid'en alene raekker ikke. Foraelder-processen er IKKE en unik identitet: starter
  // en klient flere MCP-servere fra den samme proces, har de alle samme pid — og saa
  // adopterede de hinandens faner paa stribe. Maalt med fire samtidige sessioner:
  // alle fik navnet "Claude 3", de tre aeldste mistede deres fane, og en session
  // kunne skifte til en andens. Altsaa "alt hedder Claude 1", i sin rene form, med
  // kun én udvidelse indlaest.
  //
  // Det manglende tjek staar allerede beskrevet oeverst i denne funktion: adoptér kun
  // fra en session hvis port IKKE laengere er forbundet. Er donorens port stadig i
  // live, er det en anden chat der arbejder lige nu — ikke en genstartet server.
  // Listen vedligeholdes af broen (ws_status → mcpPorts) ved hver til- og frakobling.
  // R139 (Astra, MAALT i model): adoptionen venter (mcpPorts, tabs.get) og skrev derefter sessionskortet uden at se efter igen.
  // Et kald fra en forbindelse, der lukkede imens, adopterede donorens session INDOVER den nye forbindelses session, og den nye
  // forbindelses naeste kald koerte i donorens fane. Efter hver ventetid: er kaldets forbindelse lukket, ejer porten nu faner,
  // eller er donoren aendret, adopteres intet (kontrollen staar efter den sidste ventetid, lige foer kortet skrives).
  const portenEjerFaner = () => sessions.has(port) && sessions.get(port).tabIds.size > 0;
  // R141 (Opus): kender udvidelsen broens status, er den nyere end lageret - ogsaa i det foerste filter.
  const levendePorte = broensPorte !== null ? new Set(broensPorte)
    : new Set(((await chrome.storage.local.get({ mcpPorts: [] })).mcpPorts || []).map(Number));

  let best = null;
  for (const [p, session] of sessions) {
    if (p === port || !session.tabIds.size) continue;
    if (session.pid !== pid) continue;        // en anden chat — lad den vaere
    if (levendePorte.has(Number(p))) continue; // donoren arbejder stadig — hænderne væk
    if (!best || session.tabIds.size > best.session.tabIds.size) best = { port: p, session };
  }
  if (!best) return null;
  // R140 (Astra, MAALT i model): kom donorens forbindelse tilbage under ventetiden, skiftede getSession generationen paa SAMME
  // objekt, og identitetstjekket bestod. Donoren er kun forældreløs, hvis dens generation er den samme, og dens port stadig er doed.
  const donorGen = best.session.gen;

  // Verify at least one tab survives — an orphan whose tabs the user already closed is
  // worthless, and adopting it would mask a genuinely fresh start.
  const alive = new Set();
  for (const tabId of best.session.tabIds) {
    try { await chrome.tabs.get(tabId); alive.add(tabId); } catch {}
  }
  // Den sidste ventetid: kender udvidelsen broens portliste (ws_status siden start), bruges den - uden at vente. Ellers laeses lageret,
  // og en status, der kom imens, taeller ogsaa: donoren lever, hvis EN af kilderne siger det.
  const lagerPorte = broensPorte ? [] : ((await chrome.storage.local.get({ mcpPorts: [] })).mcpPorts || []);
  const donorLever = (broensPorte !== null && broensPorte.has(Number(best.port))) || lagerPorte.map(Number).includes(Number(best.port));
  if (fraLukketForbindelse(port, gen) || portenEjerFaner() || sessions.get(best.port) !== best.session
    || best.session.gen !== donorGen || donorLever) return null;
  if (!alive.size) {
    sessions.delete(best.port);
    persistSessions();
    return null;
  }

  best.session.tabIds = alive;
  if (!alive.has(best.session.activeTabId)) best.session.activeTabId = null;
  sessions.delete(best.port);
  sessions.set(port, best.session);
  persistSessions();
  return best.session;
}

// LRU eviction cap: hver session må højst have N åbne tabs samtidigt.
// Når en ny tab tilføjes ud over cap'en, lukkes den ÆLDSTE tab i sessionen
// (insertion-order via Set) — bortset fra session.activeTabId (current tab).
// Begrundelse: Claude Code-flows kan åbne 20+ navigate(new_tab=true) per session
// over en længere conversation. Uden eviction akkumulerer disse i Chrome som
// orphan-tabs der spiser RAM + giver "extension localhost 19+" tab-noise.
//
// Hævet 10 → 20 (21/8). Ti var for lavt til reelle flows: en jagt der åbner en
// fane pr. udbyder ramte loftet midtvejs, og evictionen lukkede de faner arbejdet
// stadig byggede på — tavst, for eviction rapporterer ikke noget. Tyve matcher
// portspændet (9876-9895), så en session kan holde lige så mange faner som der
// kan køre samtidige sessioner.
const MAX_TABS_PER_SESSION = 20;

async function evictOldestTabs(session, justAddedTabId) {
  // Drop dead tab-ids først (user manually closed dem)
  for (const id of [...session.tabIds]) {
    try {
      await chrome.tabs.get(id);
    } catch {
      session.tabIds.delete(id);
    }
  }
  // Evict oldest indtil ≤ cap. Skip activeTabId og just-added tab.
  const ordered = [...session.tabIds];
  for (const oldId of ordered) {
    if (session.tabIds.size <= MAX_TABS_PER_SESSION) break;
    if (oldId === session.activeTabId) continue;
    if (oldId === justAddedTabId) continue;
    try {
      await chrome.tabs.remove(oldId);
    } catch {} // tab may already be closed
    session.tabIds.delete(oldId);
  }
}

async function addTabToSession(port, tabId, { gruppe = true } = {}) {
  const session = getSession(port);
  session.tabIds.add(tabId);
  // Sessionen lever igen — aflys en eventuel port-frigivelse (se tabs.onRemoved).
  chrome.alarms.clear(`frigiv-${port}`).catch(() => {});

  // LRU eviction: når sessionen overstiger cap, luk de ældste tabs.
  if (session.tabIds.size > MAX_TABS_PER_SESSION) {
    await evictOldestTabs(session, tabId);
  }
  // 1.32 (S4): fanen hoerer til den forbindelse (generation), der aabnede den - se releaseSession.
  if (session.gen && session.tabIds.has(tabId)) session.faneGen.set(tabId, session.gen);

  // R57 (Opus, maalt i Chrome): chrome.tabs.group flytter fanen ind i gruppens vindue. For en fane i sit eget vindue
  // (navigate eget_vindue) betoed det, at fanen blev flyttet tilbage til sessionens foerste vindue, og det nye vindue
  // forsvandt. En saadan fane grupperes ikke, og en ny gruppe samler kun faner fra samme vindue.
  if (!gruppe) { persistSessions(); return; }
  try {
    if (session.groupId !== null) {
      try {
        await chrome.tabs.group({ tabIds: [tabId], groupId: session.groupId });
      } catch {
        // Group no longer valid — will create new one below
        session.groupId = null;
      }
    }

    if (session.groupId === null) {
      const vindue = (await chrome.tabs.get(tabId).catch(() => null))?.windowId;
      const samme = [];
      for (const id of session.tabIds) {
        const t = id === tabId ? { windowId: vindue } : await chrome.tabs.get(id).catch(() => null);
        if (t && t.windowId === vindue) samme.push(id);
      }
      const groupId = await chrome.tabs.group({ tabIds: samme.length ? samme : [tabId] });
      session.groupId = groupId;
      await chrome.tabGroups.update(groupId, {
        title: gruppeTitel(session),   // #133 (S8): med optagelsens maerke, hvis sessionen optager
        color: session.color,
        collapsed: false,
      });
    }
  } catch (e) {
    console.warn('[MCP] Tab group error:', e.message);
  }

  persistSessions();
}

// #95 review (30/11): en beholdt session paa porten gives aldrig til en anden klient. Den flyttes til en negativ noegle (ingen
// forbindelse bruger den), hvor adoptOrphanedSession stadig kan give den tilbage til sin egen pid; fanerne roeres ikke.
function parkerBeholdtVedFremmed(port, pid) {
  const s = sessions.get(port);
  if (!s || s.beholdt !== true) return false;
  if (typeof pid === 'number' && s.pid === pid) { s.beholdt = false; persistSessions(); return false; }   // sin egen klient
  let noegle = -Math.abs(Number(port)) || -1;
  while (sessions.has(noegle)) noegle -= 100000;
  sessions.delete(port);
  sessions.set(noegle, s);
  persistSessions();
  return true;
}

async function releaseSession(port, gen = null) {
  const session = sessions.get(port);
  if (!session) return;
  // 1.32 (S4): frigivelsen er bestilt for forbindelsen `gen`. Ejer en NYERE forbindelse sessionen nu, gaelder den kun de
  // faner, den gamle forbindelse aabnede - aldrig sessionen, dens frist eller den nye forbindelses faner (Astra, MAALT).
  // Uden generation (en bro fra foer 1.32) som foer.
  const bestiltFor = typeof gen === 'string' ? gen : null;
  // #95 (1.35): BROWSER_MCP_KEEP_TABS. En klient som LM Studio stopper serveren, naar et svar er faerdigt, og starter den
  // igen ved naeste svar - saa hvert svar ender en forbindelse, og fanerne blev lukket et oejeblik efter. Med kontakten taget
  // gaar en UVENTET afbrydelse ud ad den FRIVILLIGE vej, der allerede findes: fanerne bliver, sessionen beholdes, og naeste
  // start adopterer den (adoptOrphanedSession matcher paa klientens pid, som er den samme saa laenge klienten koerer).
  // Gaelder BEGGE veje ud - ogsaa en frigivelse fra en TIDLIGERE forbindelse, som ellers lukker netop de faner, den
  // forrige tur aabnede, hvis den nye forbindelse naaede at melde sig foerst.
  const behold = session.keepTabs === true;
  if (bestiltFor && session.gen && session.gen !== bestiltFor) {
    if (frivilligtFrigivet.get(port) === bestiltFor) { frivilligtFrigivet.delete(port); return; }
    if (behold) return;
    for (const tabId of [...session.tabIds]) {
      if (session.faneGen.get(tabId) !== bestiltFor) continue;
      debuggerForceDetach(tabId);
      try { await chrome.tabs.remove(tabId); } catch {
        try { await chrome.tabs.get(tabId); continue; } catch {}   // findes den stadig, beholdes den (#13)
      }
      session.tabIds.delete(tabId);
      session.faneGen.delete(tabId);
      if (session.activeTabId === tabId) session.activeTabId = null;
    }
    persistSessions();
    return;
  }
  // #134 review: forbindelsen er slut, saa sessionens optagelser slutter ogsaa - ellers blev brugerens egne klik optaget videre.
  netRydSession(session);
  // #132: det samme gaelder emuleringen - fanen skal ikke staa i telefonbredde, naar agenten er vaek.
  emuRydSession(session);
  // #133: og en optagelse af sessionens fane (ogsaa med BROWSER_MCP_KEEP_TABS: forbindelsen er slut, filen lukkes hos serveren).
  optRydSession(session);
  // Frigivelsen gaelder sessionen. En frivillig bestilling taeller kun, hvis den blev bestilt for netop denne forbindelse.
  const frivillig = behold || (frivilligtFrigivet.has(port)
    && (!bestiltFor || frivilligtFrigivet.get(port) === null || frivilligtFrigivet.get(port) === bestiltFor));

  // ── Bad vi selv om frigivelsen? (FUNDET AF REVIEW 7/9) ────────────────────
  //
  // Vejen fra "sessionen er tom" til denne funktion gaar over mindst tre hop:
  // sendMessage -> offscreen sender terminate og lukker WS -> ws.onclose ->
  // session_disconnect. Aabner agenten en fane i de ~50 ms undervejs, lukkede
  // oprydningen herunder DEN fane — paa grundlag af en beslutning der blev truffet
  // foer fanen fandtes. Det er praecis "agenten holder pause og genoptager"-
  // scenariet frigivelsen er bygget til at understoette.
  //
  // En UVENTET afbrydelse (chatten er vaek) skal stadig lukke fanerne — derfor
  // skelnes der, i stedet for bare at tjekke om sessionen er tom.
  // #12: sessionen forsvinder her — dens frist skal med, uanset hvilken vej vi gaar ud.
  chrome.alarms.clear(`frigiv-${port}`).catch(() => {});

  if (frivillig) {
    frivilligtFrigivet.delete(port);
    if (session.tabIds.size) {
      // Sessionen arbejder igen. Behold den, saa naeste binding kan adoptere den
      // (adoptOrphanedSession finder donorer med samme pid OG faner).
      // #95 review (30/11): beholdt AF KONTAKTEN betyder «forbindelsen er vaek, fanerne venter paa samme klient». En anden
      // klient, der faar porten imens, maa ikke arve dem (se parkerBeholdt).
      if (behold) session.beholdt = true;
      persistSessions();
      return;
    }
    sessions.delete(port);
    persistSessions();
    return;
  }

  // Detach debugger + close all session tabs
  //
  // #13: fejlene blev slugt her, og `sessions.delete(port)` koerte alligevel. En fane der
  // ikke KUNNE lukkes blev dermed foraeldreloes: stadig aaben, stadig i en farvet gruppe,
  // men uden for enhver session — usynlig for list_tabs og aldrig ryddet op. Praeeksisterende,
  // men v1.29 slipper porte langt oftere, saa stien koeres langt hyppigere end foer.
  frivilligtFrigivet.delete(port);   // en bestilling for en anden forbindelse maa ikke overleve til den naeste
  // 1.32 (S4): sessionen tages ud af kortet FOER foerste await. En kommando fra en ny forbindelse paa porten, der kommer imens
  // fanerne lukkes, faar en frisk session i stedet for den, der ryddes - og som ellers blev slettet bagefter med den nye
  // forbindelses fane i.
  sessions.delete(port);
  const stadigAabne = new Set();
  for (const tabId of [...session.tabIds]) {
    debuggerForceDetach(tabId);
    try {
      await chrome.tabs.remove(tabId);
      session.tabIds.delete(tabId);
    } catch {
      // Fanen kan vaere lukket i forvejen — saa er den vaek, og det er fint. Findes den
      // stadig, beholder vi den: bedre en session der lever lidt for laenge end en fane
      // ingen ejer.
      try {
        await chrome.tabs.get(tabId);
        stadigAabne.add(tabId);
      } catch {
        session.tabIds.delete(tabId);
      }
    }
  }

  if (stadigAabne.size) {
    session.tabIds = stadigAabne;
    // 1.32 (S4): tog en ny forbindelse porten imens, ejer den pladsen; de faner, der ikke kunne lukkes, beholder vi ikke
    // under dens session (den nye forbindelse maa ikke arve en doed forbindelses faner).
    if (!sessions.has(port)) {
      console.warn('[BG] kunne ikke lukke', [...stadigAabne], '— sessionen beholdes saa fanerne ikke strander');
      sessions.set(port, session);
    } else {
      console.warn('[BG] kunne ikke lukke', [...stadigAabne], '— og porten har allerede en ny session; fanerne er ikke laengere i en session');
    }
  }
  persistSessions();
}

function persistSessions() {
  const data = {};
  for (const [port, session] of sessions) {
    data[port] = {
      tabIds: [...session.tabIds],
      activeTabId: session.activeTabId,
      egneVinduer: [...(session.egneVinduer || [])],   // 1.37 (row 8.1, round 2b): without it the tab guard forgets own-window tabs after a restart of the service worker
      groupId: session.groupId,
      color: session.color,
      label: session.label,
      klient: session.klient ?? null,   // 1.36: uden denne hedder en Codex-session «Claude N» efter en genstart af service workeren
      egetNavn: session.egetNavn === true,   // #91: uden maerket skriver gendannelsen navnet om til Claude N
      nummer: session.nummer ?? null,   // uden denne mister en gendannet session sin plads og kan kollidere
      pid: session.pid ?? null,   // uden denne adopterer en genstartet service worker paa tvaers af chats igen
      keepTabs: session.keepTabs === true,   // #95: uden denne lukker en frigivelse efter en genstart af service workeren fanerne alligevel
      beholdt: session.beholdt === true,   // #95 review
      // 1.32 (S4): uden disse kan en frigivelse fra en gammel forbindelse efter en genstart ikke kende sine egne faner
      gen: session.gen ?? null,
      faneGen: Object.fromEntries([...(session.faneGen || [])].filter(([t]) => session.tabIds.has(t))),
    };
  }
  chrome.storage.local.set({ sessions: data });
}

// Get the active tab for this session (last navigated), or create one.
// activate=false (default): runs in background — no focus stealing.
// activate=true: only for commands that NEED visible tab (screenshot, ask_user, navigate, execute_script).
async function getSessionTab(port, activate = false, opretMed = null) {
  const session = getSession(port);
  let target = null;
  // Remember our OWN about:blank placeholder so we reuse it instead of spawning another
  // on every read-only call before the first navigate (FIX-4: about:blank proliferation).
  let blankFallback = null;
  const consider = (tab) => {
    if (!tab) return false;
    if (tab.url.startsWith('chrome://')) return false;
    if (tab.url.startsWith('about:')) { if (!blankFallback) blankFallback = tab; return false; }
    return true;
  };

  // R112/R113 (Astra 2, Opus N-c): et opslag kan haenge laenge (ogsaa ud over serverens 30 s, der ikke stopper arbejdet her).
  // Har et andet kald imens aendret sessionens aktive fane (skiftet til, oprettet eller lukket en fane), stopper dette kald,
  // foer det handler: efter hvert opslag - ogsaa et, der LYKKES - i reserve-loekken og foer en fane oprettes.
  let forventetAktiv = session.activeTabId;
  const sessionUroert = () => {
    if (session.activeTabId !== forventetAktiv) {
      const e = new Error('The session\'s active tab changed while this call was waiting for Chrome (another call switched ' +
        'to, opened or closed a tab), so this call stopped before acting on a tab: nothing was sent, and no tab was created ' +
        'or made active. Call again.');
      e.sessionSkiftet = true;
      throw e;
    }
  };

  // Prefer the active (last navigated) tab.
  // 1.33 (privat rapport 2.4): ogsaa naar den aktive fane er sessionens egen tomme about:-side. Foer blev den sprunget over,
  // og kaldet tog stille en anden af sessionens faner - navigate skrev i fane A, mens B = about:blank var aktiv (MAALT).
  let aktivChrome = false;
  if (session.activeTabId) {
    const aktiv = session.activeTabId;   // FIX-17 / R112: det id, der faktisk slaas op - laest FOER opslaget
    try {
      const tab = await chrome.tabs.get(aktiv);
      // R113: ogsaa et vellykket, men sent opslag - ellers sendte et gammelt kald sin adresse eller sit script til den gamle fane.
      sessionUroert();
      if (tab.url.startsWith('chrome://')) aktivChrome = true;
      else target = tab;
    } catch (e) {
      if (e && e.sessionSkiftet) throw e;
      sessionUroert();
      session.activeTabId = null;
      forventetAktiv = null;
      session.tabIds.delete(aktiv);
    }
  }

  // Ingen aktiv fane: den blev lukket (af agenten eller brugeren), eller den blev aldrig valgt.
  // 1.33 (privat rapport 3.2): foer valgtes stille den foerste brugbare af sessionens oevrige faner, og navigate skrev hen over
  // en side, brugeren arbejdede i (MAALT paa 1.27.1). Nu gaettes der ikke: har sessionen en fane med indhold, svarer kaldet med
  // listen og sender intet. Doede faner ryddes og egne tomme faner genbruges som foer.
  // 1.36.1 (Codex round 3): a chrome:// active tab used to skip that list for EVERY call, so a read-only call created a fresh
  // about:blank next to the session's content tabs, and at the cap evictOldestTabs closed the oldest working tab (a read must
  // never close or change a tab that has content). Now a chrome:// active tab gets a new tab only when the call carries an
  // address (navigate: the tab is created WITH the address and writes over nothing), or the session's own blank placeholder is
  // reused (it closes nothing and holds no content). Every other call answers with the list.
  if (!target) {
    const medIndhold = [];
    for (const tabId of [...session.tabIds]) {
      try {
        const tab = await chrome.tabs.get(tabId);
        sessionUroert();
        if (consider(tab)) medIndhold.push(tab);
      } catch (e) {
        if (e && e.sessionSkiftet) throw e;
        sessionUroert();
        session.tabIds.delete(tabId);
      }
    }
    if (medIndhold.length && !(aktivChrome && (opretMed || blankFallback))) {
      persistSessions();
      const liste = (await Promise.all(medIndhold.slice(0, 10).map(faneTilListe))).join('; ');
      const aarsag = aktivChrome
        ? 'This session\'s active tab is a chrome:// page, which cannot be scripted, so '
        : 'This session has no active tab (the tab it worked in was closed, by the agent or the user), so ';
      const e = new Error(aarsag +
        'this call did not guess which of the session\'s other tabs to use: nothing was sent, and no tab was changed. ' +
        `The session's tabs: ${liste}${medIndhold.length > 10 ? ` (and ${medIndhold.length - 10} more)` : ''}. Call ` +
        'browser_switch_tab with the tab you mean, or browser_navigate with new_tab: true.');
      e.ingenAktiv = true;
      throw e;
    }
  }

  // Reuse our own blank placeholder rather than spawning yet another one (FIX-4).
  if (!target && blankFallback) {
    sessionUroert();
    target = blankFallback;
    skiftAktiv(session, target.id);
    persistSessions();
  }

  // No usable tab at all — create ONE placeholder and pin it as the active tab so the
  // NEXT call reuses it (FIX-4) instead of creating a fresh about:blank every time.
  // Gustav 9/10 (set i sin egen Chrome): en ny sessions foerste navigate aabnede foerst en tom about:blank-fane og skiftede
  // den saa til adressen - about:blank stod hver gang som det foerste. Kender kalderen adressen (navigate), oprettes fanen
  // direkte med den.
  if (!target) {
    sessionUroert();
    target = await chrome.tabs.create({ url: opretMed || 'about:blank', active: false });
    // R111: feltet fortaeller navigate, at adressen ER sendt (fanen blev oprettet med den).
    if (opretMed) target.oprettetMedUrl = true;
    await addTabToSession(port, target.id);
    skiftAktiv(session, target.id);
    persistSessions();
    // fall through to the activate branch (SC-3: previously returned early, skipping it)
  }

  // Activate the tab WITHOUT stealing the user\'s focus (FIX-1). This is a BACKGROUND tool:
  // screenshot/press_key run constantly, so we must NOT chrome.windows.update({focused:true})
  // here — that yanked Chrome to the foreground on every action. We only (a) un-minimize a
  // minimized window (needed so it can composite) and (b) make the tab active within its
  // window. The truly-occluded (covered) case is handled as a bounded last-resort
  // raise-and-restore inside the screenshot handler only.
  if (activate) {
    try {
      if (target.windowId != null) {
        const win = await chrome.windows.get(target.windowId).catch(() => null);
        if (win && win.state === 'minimized') {
          await chrome.windows.update(target.windowId, { state: 'normal' }); // no focused:true
        }
      }
      if (!target.active) await chrome.tabs.update(target.id, { active: true });
      await new Promise(r => setTimeout(r, 150));
      target = await chrome.tabs.get(target.id);
    } catch { /* best-effort; capture path surfaces the real error */ }
  }

  return target;
}

// ── Chrome Debugger API Helpers (CSP-bypass for Google, Stripe, Slack) ─────

// ── 1.34 (#188, F3): agenten naar aldrig udvidelsens egne sider ──────────────────────────────────────────────────────────
// En udvidelsesside (popup.html, offscreen.html) har udvidelsens rettigheder og dens IndexedDB. Et script dér kunne laese alle
// faner og alle cookies (chrome.tabs, chrome.cookies) og udvidelsens lager, og det kunne laese parringens noegle eller skrive en ny.
// Vagten afgoer paa adressens OPRINDELSE, ikke paa dens tekst: `popup.html` (relativ) loeses af tabs-API'et op til udvidelsens egen
// side, og `chrome-extension:/<id>/popup.html` (én skraastreg) har ingen vaert i JavaScript. Er protokollen chrome-extension: - uanset
// vaert og bogstavstoerrelse - er det en udvidelsesside, ogsaa en anden udvidelses. view-source:, blob: og filesystem: baerer
// oprindelsen i selve stien og foelges ind.
function egenSideAdresse(adresse, dybde = 0) {
  if (adresse == null) return false;
  let u;
  try { u = new URL(String(adresse)); } catch { return false; }
  const p = u.protocol.toLowerCase();
  if (p === 'chrome-extension:') return true;
  if (dybde < 3 && (p === 'view-source:' || p === 'blob:' || p === 'filesystem:')) return egenSideAdresse(u.pathname, dybde + 1);
  return false;
}
// En fane, hvis adresse ELLER ventende adresse er en udvidelsesside. En navigation, der venter, staar kun i pendingUrl, og
// `url || pendingUrl` ville vaelge den GAMLE adresse - derfor tjekkes begge.
function egenSideIFane(tab) {
  return !!tab && (egenSideAdresse(tab.url) || egenSideAdresse(tab.pendingUrl));
}
const EGEN_SIDE_NOTE = 'Browser MCP does not open or act on its own extension pages. Nothing was sent.';
function egenSideFejl() {
  const e = new Error(`The tab shows an extension page (chrome-extension:). ${EGEN_SIDE_NOTE} Use another tab.`);
  e.ikkeSendt = true;   // koerAgentKode og cdpSend proever ikke igen en fejl, der kom foer afsendelsen
  e.egenSide = true;
  return e;
}
// Foer hver tilkobling af debuggeren og foer hver indsproejtning paa en fane. Findes fanen ikke, faar selve kaldet sin egen fejl.
// Vagten slaar fanen op ved HVERT kald, undtagen i CAPTCHA-kontrollen lige efter et navigationsbevis (captchaEfterBevis): dér laeses
// den fane, som beviset saa, saa svaret ikke venter paa et nyt, ubegraenset faneopslag efter beviset (R109/R112).
async function vagtEgenSide(tabId) {
  let tab = null;
  const bevist = egenSideBevist.get(tabId);
  if (bevist && Date.now() < bevist.indtil) tab = bevist.fane;
  else {
    try { tab = await chrome.tabs.get(tabId); } catch { return; }
  }
  if (egenSideIFane(tab)) throw egenSideFejl();
}
const EGEN_SIDE_BEVIS_MS = 2000;
const egenSideBevist = new Map();   // tabId -> { fane, indtil }: fanen, som et navigationsbevis lige har set
// CAPTCHA-kontrollen efter et navigationsbevis. Vagten laeser beviset (adresse og ventende adresse) i stedet for et nyt opslag, og
// kun i et kort vindue; er beviset en udvidelsesside, afviser vagten stadig.
function captchaEfterBevis(tabId, bevisFane) {
  if (!bevisFane) return detectCaptcha(tabId);
  const mit = { fane: bevisFane, indtil: Date.now() + EGEN_SIDE_BEVIS_MS };
  egenSideBevist.set(tabId, mit);
  const loefte = detectCaptcha(tabId);   // selve loeftet gives videre, uaendret: kalderen saetter sin frist paa det
  const ryd = () => { if (egenSideBevist.get(tabId) === mit) egenSideBevist.delete(tabId); };
  loefte.then(ryd, ryd);
  return loefte;
}
// Den ENESTE vej til chrome.scripting.executeScript: hver indsproejtning gaar forbi vagten.
// foerSend (valgfri): koerer synkront LIGE foer afsendelsen; svarer den false, sendes intet og svaret er en tom liste.
async function indsproejt(options, foerSend = null) {
  await vagtEgenSide(options.target.tabId);
  if (foerSend && foerSend() === false) return [];
  return chrome.scripting.executeScript(options);
}

// Track which tabs have debugger attached to avoid repeated attach/detach
const debuggerAttached = new Set();
// 1.37 (row 8.1): tabs where the PERSON cancelled Chrome's "debugger" bar (onDetach reason canceled_by_user). The tab guard's question
// (tab_metrics) leaves them alone until the agent itself attaches again, so the bar does not come back by itself within a minute.
// Kept in storage.session like the emulation state (the service worker sleeps between the guard's minutes; a browser restart clears it).
const annulleretAfBrugeren = new Set();
const annulleretKlar = Promise.resolve().then(() => chrome.storage.session.get({ bmcpAnnulleret: [] })).then((d) => {
  for (const id of (d && Array.isArray(d.bmcpAnnulleret) ? d.bmcpAnnulleret : [])) if (Number.isInteger(id)) annulleretAfBrugeren.add(id);
}).catch(() => {});
function annulleretGem() {
  try { Promise.resolve(chrome.storage.session.set({ bmcpAnnulleret: [...annulleretAfBrugeren] })).catch(() => {}); } catch { /* no storage in tests */ }
}
function annulleretRyd(tabId) { if (annulleretAfBrugeren.delete(tabId)) annulleretGem(); }

// Verify Chrome\'s actual debugger-truth before trusting local cache.
// Fixes "ghost-attached" state where Set says attached but Chrome side is gone
// (happens on SW lifecycle events, user-canceled banners, anti-automation evictions).
async function verifyAttachedWithChrome(tabId) {
  try {
    const targets = await chrome.debugger.getTargets();
    const t = targets.find(x => x.tabId === tabId);
    return !!t?.attached;
  } catch {
    return false; // assume not-attached on API error
  }
}

async function debuggerAttach(tabId, { forsoeg = 3 } = {}) {
  // 1.34 (#188, F3): foerst, ogsaa foer hurtigstien - en fane, der allerede er tilsluttet, kan have navigeret til en udvidelsesside.
  await vagtEgenSide(tabId);
  // First check local cache — fast path
  if (debuggerAttached.has(tabId)) {
    // Verify with Chrome before trusting cache (cheap, ~1ms)
    if (await verifyAttachedWithChrome(tabId)) {
      // #132: lykkedes det ikke at saette emuleringen paa igen ved tilkoblingen, proeves det her (hoejst tre gange i alt).
      const emu = emulering.get(tabId);
      if (emu && emu.applied === false && (emu.forsoeg || 0) < 3) await emuGenanvend(tabId);
      return;
    }
    // Cache was stale — Chrome doesn't actually have us attached
    debuggerAttached.delete(tabId);
  }

  // Up to 3 attempts. A "ghost attach" (attach resolves but getTargets shows the tab
  // NOT attached) is usually TRANSIENT: the page is mid-navigation/reload — e.g. the
  // Metro dev-server rebuilding localhost:8081 auto-detaches the debugger. Retrying
  // after a short delay lets the reload settle. Only a ghost that survives all retries
  // is a real user-canceled banner. (Previously we threw on the first ghost, which made
  // dev-server URLs unusable during their initial bundle.)
  let lastMsg = '';
  // forsoeg: omridset (#106) proever kun én gang - vaerktoejet tilslutter selv med alle tre lige efter.
  for (let attempt = 0; attempt < forsoeg; attempt++) {
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      if (await verifyAttachedWithChrome(tabId)) {
        debuggerAttached.add(tabId);
        annulleretRyd(tabId);   // 1.37 (row 8.1): the agent attaches itself, so the person's cancel is over
        // #100: Page-domaenet slaas til paa den session, der lige er oprettet - se slaaSideDomaeneTil.
        // Uden await: CDP behandler kommandoer i raekkefoelge paa samme session, saa enable naar frem
        // foer det naeste kald. Ventede vi, laante vi tid fra kaldets egen frist - og en side, der er
        // travl laengere end porten, ville se fri ud, naar porten endelig maalte (dialog-1303 S7+T4).
        slaaSideDomaeneTil(tabId).catch(() => {});
        // #132: Chrome glemmer emuleringen ved frakobling. Den saettes paa igen her og VENTES paa (kun naar fanen har en),
        // saa det kald, der udloeste tilkoblingen, ikke ser siden i fuld bredde.
        await emuleringKlar;   // en frisk service worker har maaske ikke laest den gemte tilstand endnu
        if (emulering.has(tabId)) await emuGenanvend(tabId);
        return;
      }
      // Ghost — detach cleanly so the next attempt starts fresh, then retry.
      lastMsg = 'attach resolved but Chrome shows tab not attached (ghost — page likely mid-reload)';
      try { await chrome.debugger.detach({ tabId }); } catch {}
      netAfbryd(tabId, 'the debugger connection was lost');   // #134: en ny forbindelse har ikke Network taendt
    } catch (e) {
      // MAALT 31/8 af den nye udvidelses-test: her stod `includes('Already attached')`
      // med stort A. Chromes faktiske besked er "Another debugger is already attached
      // to the tab with id: N" — med lille. Tjekket ramte ALDRIG. Resultat: naar en
      // anden debugger havde fanen (DevTools aabent, en anden udvidelse), blev det
      // behandlet som en fejl, proevet tre gange, og kastet — i stedet for bare at
      // bruge den session der allerede fandtes.
      if (/already attached/i.test(e.message || '')) {
        // Chrome side has session — sync local cache
        debuggerAttached.add(tabId);
        annulleretRyd(tabId);   // 1.37 (row 8.1)
        // #100: ogsaa her - det er en session, VI ikke har sat op, saa Page kan sagtens vaere slaaet fra.
        slaaSideDomaeneTil(tabId).catch(() => {});
        return;
      }
      // "Cannot attach"/"canceled" can also be transient during navigation — retry too.
      lastMsg = e.message || String(e);
    }
    if (attempt < forsoeg - 1) await new Promise(r => setTimeout(r, 250 + attempt * 250));
  }
  throw new Error(
    `Debugger attach failed after ${forsoeg} attempt${forsoeg === 1 ? '' : 's'} (tab ${tabId}). Last: ${lastMsg}. ` +
    `If persistent: the page may be continuously reloading (dev-server mid-build — wait, then retry), ` +
    `or the user canceled Chrome\'s debugger banner — reload Browser MCP (chrome://extensions/ → ↻) or restart Chrome.`
  );
}

async function debuggerDetach(tabId) {
  // Don't detach immediately — keep attached for subsequent commands.
  // Will be cleaned up when tab closes or session ends.
}

function debuggerForceDetach(tabId) {
  // #134 review: vores EGEN frakobling fyrer ikke onDetach (R108), saa optagelsen maerkes afbrudt her.
  netAfbryd(tabId, 'the debugger was detached');
  emuFrakoblet(tabId);   // #132
  optFrakoblet(tabId);   // #133 (B3): vores egen frakobling fyrer ikke onDetach; optagelsen slutter og tilsluttes ikke igen
  dlFrakoblet(tabId, 'detached');   // 2.5c: likewise a download that was coming in through this tab
  dialogFaneMistet(tabId, false);   // #159: and no Closed will come for a dialog known on this tab - kept, it would shut the page tools out for good
  if (!debuggerAttached.has(tabId)) return;
  debuggerAttached.delete(tabId);
  try {
    chrome.debugger.detach({ tabId });
  } catch {}
}

// Sync local Set when Chrome auto-detaches (navigation, idle, devtools opened, etc.)
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId) {
    debuggerAttached.delete(source.tabId);
    if (reason === 'canceled_by_user') { annulleretAfBrugeren.add(source.tabId); annulleretGem(); }   // 1.37 (row 8.1): see annulleretAfBrugeren
    // #134: optagelsen lever af debugger-forbindelsen. Det, der blev set, bliver staaende, og naeste laesning siger det.
    emuFrakoblet(source.tabId);   // #132: Chrome har glemt emuleringen; den saettes paa igen ved naeste tilkobling
    dlFrakoblet(source.tabId, reason);   // 2.5c: a download that was coming in through this tab ends (debugger-detached, or tab-closed)
    netAfbryd(source.tabId, reason === 'target_closed' ? 'the tab closed or left the web' : 'the debugger was detached' + (reason ? ` (${reason})` : ''));
    // #133 (B3, T2): optagelsen slutter og tilsluttes ikke igen. target_closed kommer ogsaa, naar fanen gaar til chrome:// og lever (R108).
    if (optagelse && optagelse.tabId === source.tabId) {
      if (reason === 'target_closed') {
        const id0 = source.tabId;
        Promise.resolve().then(() => chrome.tabs.get(id0))
          .then((t) => optFrakoblet(id0, t ? 'page-not-recordable' : 'tab-closed'), () => optFrakoblet(id0, 'tab-closed'));
      } else {
        optFrakoblet(source.tabId, 'debugger-detached');
      }
    }
    // #69 (1.30.3): en boks, koordinatoren kendte, er nu ukendt - ingen Closed kommer herfra.
    // R108 (Opus, maalt i Chrome): target_closed kommer OGSAA, naar fanen navigerer til chrome:// eller Chrome-butikken,
    // og fanen lever. Chrome spoerges, foer fanen regnes som lukket.
    const id = source.tabId;
    if (reason === 'target_closed') {
      Promise.resolve().then(() => chrome.tabs.get(id)).then((t) => dialogFaneMistet(id, !t), () => dialogFaneMistet(id, true));
    } else {
      dialogFaneMistet(id, false);
    }
    if (reason && reason !== 'target_closed') {
      console.log(`[MCP] Debugger auto-detached from tab ${source.tabId} (reason: ${reason})`);
    }
  }
});

// Methods that are safe to retry without double-effect.
// Side-effectful methods (Input.*, DOM.setFileInputFiles) must NEVER auto-retry:
// Chrome may detach AFTER processing the input (e.g., keystroke triggered navigation),
// and a blind retry would double-type or double-click.
// MAALT 9/9-2026 (fundet af Astra, reproduceret her): `Runtime.evaluate` stod paa listen,
// fordi de fleste kald er laesninger. Men vi kan ikke afgoere paa metodenavnet om et
// udtryk MUTERER — og flere af dem goer:
//   * settle-udtrykket i debuggerClick FYRER reserveloesnings-klikket
//   * scroll'ens reserveloesning kalder window.scrollBy
//   * fill skriver i feltet gennem evalAttached
// Reproduktion: cdpSend(1,'Runtime.evaluate',{expression:'window.tael++'}) med en
// detach-fejl koerte udtrykket FIRE gange. Paa en SPA hvor debuggeren falder af, kunne
// det altsaa lande fire klik — paa en knap der maaske bestiller noget.
//
// Vi kan ikke skelne, saa standarden skal vaere sikker. Falder debuggeren af midt i en
// evaluering, faar kalderen fejlen og kan selv beslutte om det er forsvarligt at gentage.
// Prisen er en tabt gentagelse paa anti-automatiserings-sider; alternativet er et
// dobbeltklik, og de to ting er ikke lige slemme.
const RETRYABLE_CDP_METHODS = new Set([
  'DOM.getDocument',
  'DOM.querySelector',
  'DOM.querySelectorAll',
  'DOM.focus',
  'DOM.describeNode',
  'Runtime.enable',
  'Page.captureScreenshot',
  'Page.printToPDF',   // 1.35: laeser kun siden
  'Page.enable',
  'Network.enable',
  'Network.disable',
  'Network.getResponseBody',
]);

// CDP wrapper with auto-recovery: re-attaches on detach errors.
// For read-only methods (whitelist above), retries once after re-attach.
// For side-effectful methods, only re-attaches and throws — caller must decide.
// MAALT 8/9-2026: `Input.dispatchMouseEvent` med mouseWheel indfrier ALDRIG sit loefte.
// `browser_scroll` med pixels ramte derfor serverens 30-sekunders-loft 6 kald ud af 6,
// paa baade en kort og en lang side — og den `window.scrollBy` der er skrevet til netop
// det tilfaelde, ligger i et `catch` og kunne aldrig naas. En haenger er ikke en exception.
// Fristen findes for at reserveloesningen kan naas. Alt der HAR en reserveloesning skal
// kunne naas via en frist, ikke kun via en fejl.
// Foerste udgave satte 1.500 ms paa ALT. Astra fandt 9/9 at det indfoerte en ny fejlklasse:
// dialog-ventetider bruger 3.000 ms, og et Page.captureScreenshot paa en tung side kan
// lovligt tage laengere. Fristen skar dem over, og skaermbilledets reserveloesning blev
// dermed naaet i almindelig drift — se rettelse B nedenfor.
//
// Den hang der blev MAALT var Input.dispatchMouseEvent med mouseWheel, som aldrig indfrier
// sit loefte. Laesekald har i forvejen deres egne ydre frister (evaluerTaalmodigt).
// Derfor: kort frist paa input-kald, og en rundhaandet bagstopper paa resten — stadig under
// serverens 30 s, saa kalderens reserveloesning kan naas.
const CDP_FRIST_INPUT_MS = 1500;
const CDP_FRIST_MS = 8000;
// MAALT 9/9 af reviewet: ét loft paa alt braekker tre ting. Et skaermbillede paa en tung
// side bruger lovligt mere end 8 s; `execute_script` med awaitPromise venter paa BRUGERENS
// egen kode, som serveren giver 30 s; og et enkelt tastetryk paa en side med validering
// pr. anslag kan lovligt overskride input-fristen. Fristen skal derfor kende kaldet.
const CDP_FRIST_TUNG_MS = 20000;   // under serverens 30 s, men over alt lovligt

function cdpFrist(method, params) {
  const m = String(method);
  // Brugerens egen kode maa vente: awaitPromise betyder "vent paa dette loefte". R131 (Opus, maalt i Chrome): 20 s skar et
  // loefte paa 21 s over, som 1.30.3 besvarede (MAIN-vejen havde ingen frist under serverens). Fristen foelger derfor
  // serverens standardfrist minus hjemrejsen - samme udledning som skaermbilledets budget. Kun koerAgentKode bruger awaitPromise.
  // R137: for agentkodens to vaerktoejer venter serveren selv laengere end det (se AGENTKODE_FRIST); budgettet her er uaendret.
  if (m === 'Runtime.evaluate' && params && params.awaitPromise) return SERVER_FRIST_MS - SVARETS_HJEMREJSE_MS;
  if (m === 'Page.printToPDF') return PDF_LOFT.fristMs;   // 1.35: én frist for PDF'en, den samme som vaerktoejets egen
  if (m === 'Page.captureScreenshot' || m === 'Network.getResponseBody') return CDP_FRIST_TUNG_MS;
  return m.startsWith('Input.') ? CDP_FRIST_INPUT_MS : CDP_FRIST_MS;
}

// Skaermbilledet har et budget for HELE kaeden, ikke kun pr. kald.
// MAALT 11/9 af Astra (sign-off, R5 F8): standardoptagelsen hang og koblede foerst fra efter 19 s. cdpSend gentog den,
// fordi den staar som sikker at gentage, og billedet kom efter ca. 38 s - serveren havde opgivet ved 30 s. I 1.29.0
// sendte en frist paa 8 s kaldet videre til fromSurface:false, som svarede paa et halvt sekund.
// Standardoptagelsen faar derfor 10 s. Reserven faar resten af budgettet, saa svaret naar frem foer serverens frist.
// MAALT 11/9 af Fable (e2e-review): haenger BEGGE optagelser, haevede 1.29.0 vinduet og leverede et billede efter 16,7 s.
// En frist afskar den sidste udvej her, saa der kom intet billede. Budgettet reserverer derfor haevMs til den haevede runde.
//
// MAALT 12/9 af Astra (tredje runde paa samme sted): en gentilslutning paa 12,5 s betoed at kandidaten opgav efter 26,9 s,
// hvor 1.29.0 leverede et billede efter 29,2 s. Aarsagen var ikke logikken, men TALLET: 26 s var valgt frit, ikke udledt.
// Hver runde fandt et nyt scenarie i de 4 sekunder vi gav bort. Budgettet er derfor nu udledt af det eneste tal der
// betyder noget - serverens standardfrist pr. kald (KALD_FRIST_MS i mcp-server/index.js) - minus den tid svaret skal
// bruge paa at komme tilbage gennem broen. Aendres serverens standardfrist, skal tallet her aendres med (det er ikke koblet).
// R137: for execute_script og select_frame venter serveren KALD_FRIST_MS + AGENTKODE_MARGEN_MS (30 + 15 s), altsaa laengere
// end budgettet her, saa svaret naar frem, ogsaa naar Chromes browsertraad er lammet. Budgettet her er det samme for alle.
const SERVER_FRIST_MS = 30000;      // KALD_FRIST_MS i mcp-server/index.js (serverens standardfrist pr. vaerktoejskald)
// MAALT 12/9 af Astra: hjemrejsen for en skaermbillede-stor nyttelast over den lokale WebSocket er 84-154 ms
// (0,5 / 2 / 8 MB, tre maalinger hver). 1500 ms var 10x det - altsaa endnu et frit valgt tal i den regel der lige var
// lukket. 500 ms er tre gange det maalte og krymper baandet, hvor 1.29.0 leverer og vi ikke goer, fra ~1,35 s til ~0,35 s.
const SVARETS_HJEMREJSE_MS = 500;   // udvidelse -> offscreen -> WebSocket -> server
function skaermbilledeFrister() {
  return { foersteMs: 10000, samletMs: SERVER_FRIST_MS - SVARETS_HJEMREJSE_MS, haevMs: 8000 };
}

// wait_for_network har samme loft hos serveren (30 s). MAALT 11/9 af Astra (e2e-review): svaret kom efter 13 s, body-kaldet
// fik CDP_FRIST_TUNG_MS (20 s) oveni, og serveren opgav ved 30 s, hvor 1.29.0 svarede efter 21 s med body:null.
// Hele vaerktoejet har derfor ét budget, og body-kaldet faar kun det der er tilbage.
// Astra (efterproevning af c826f63): budgettet skar en body over der kom efter 27 s + 2 s, som 1.29.0 leverede efter 29 s.
// Body-kaldet faar derfor aldrig kortere tid end 1.29.0's frist (CDP_FRIST_MS) og aldrig mere end CDP_FRIST_TUNG_MS.
// MAALT 12/9 af Astra: her stod 28000 haardkodet - det SAMME frie tal som skaermbilledets budget lige var sluppet af med.
// Begge budgetter udledes nu af serverens egen frist, saa reglen gaelder hele vejen og ikke kun dér hvor den blev fundet.
function netvaerkFrister() {
  return { budgetMs: SERVER_FRIST_MS - SVARETS_HJEMREJSE_MS, bodyMinMs: CDP_FRIST_MS, bodyMaxMs: CDP_FRIST_TUNG_MS };
}

// ── #132 (1.35): browser_emulate - se siden som en telefon ser den ────────────────────────────────────────────────
// Oensket af arasmileska (27/11-2026): der var ingen vej til at se en side i telefonbredde. Vaerktoejet saetter
// DevTools' egne tilsidesaettelser (Emulation-domaenet) paa SESSIONENS fane: visningens stoerrelse, pixeltaethed,
// mobil-tilstand, beroering, user agent og lyst/moerkt tema.
// Reglerne:
//  - Kun sessionens egen fane. Brugerens faner roeres aldrig.
//  - Et kald ERSTATTER fanens emulering (det, der ikke naevnes, nulstilles), saa svaret altid viser hele tilstanden.
//  - Chrome glemmer tilsidesaettelserne, naar debuggeren kobles fra. Tilstanden huskes her og saettes paa igen ved
//    naeste tilkobling, saa den ikke forsvinder midt i et arbejde.
//  - Den slutter med reset, naar fanen lukkes, naar chattens forbindelse slutter, og naar brugeren trykker «Stop all agents».
const EMU_FORVALG = {
  phone: { width: 390, height: 844, device_scale_factor: 3, mobile: true, touch: true },
  tablet: { width: 820, height: 1180, device_scale_factor: 2, mobile: true, touch: true },
  desktop: { width: 1280, height: 800, device_scale_factor: 1, mobile: false, touch: false },
};
// sendMs: ét kald til Chrome · genMs: ALT, hvad en ny tilkobling maa bruge paa at saette emuleringen paa igen (det er andre
// vaerktoejers tid) · pixels: stoerste side i enhedspixels (bredde x taethed), saa et skaermbillede ikke bliver paa 1 GB.
const EMU_LOFT = { sendMs: 3000, genMs: 1500, uaTegn: 400, pixels: 8192 };
const EMU_NOEGLE = 'bmcpEmulering';
const emulering = new Map();   // tabId -> { width?, height?, device_scale_factor?, mobile?, touch?, user_agent?, color_scheme?, applied }
// Tilstanden overlever en genstart af service workeren (tilsidesaettelserne bliver i fanen, saa laenge debuggeren er
// koblet til), men ikke en genstart af browseren - praecis som storage.session.
const emuleringKlar = Promise.resolve().then(() => chrome.storage.session.get({ [EMU_NOEGLE]: {} })).then((d) => {
  for (const [id, ind] of Object.entries((d && d[EMU_NOEGLE]) || {})) if (ind && typeof ind === 'object') emulering.set(Number(id), ind);
}).catch(() => {});
function emuGem() {
  try { Promise.resolve(chrome.storage.session.set({ [EMU_NOEGLE]: Object.fromEntries(emulering) })).catch(() => {}); } catch { /* intet lager i proever */ }
}
// Laeser og tjekker parametrene. Svarer { fejl } eller { ind } (ind = null: kaldet beder kun om status).
function emuLaes(params) {
  const p = params || {};
  let ind = {};
  if (p.preset != null) {
    const navn = String(p.preset).toLowerCase();
    const f = Object.hasOwn(EMU_FORVALG, navn) ? EMU_FORVALG[navn] : null;
    if (!f) return { fejl: { ok: false, error: 'invalid-preset', preset: String(p.preset).slice(0, 20), note: 'preset is "phone" (390x844), "tablet" (820x1180) or "desktop" (1280x800).' } };
    ind = { ...f };
  }
  const tal = (navn, min, max, hel) => {
    if (p[navn] == null) return null;
    const v = Number(p[navn]);
    if (!Number.isFinite(v) || v < min || v > max || (hel && !Number.isInteger(v))) return { fejl: navn };
    return { v };
  };
  for (const [navn, min, max, hel] of [['width', 200, 3840, true], ['height', 200, 4320, true], ['device_scale_factor', 0.5, 4, false]]) {
    const r = tal(navn, min, max, hel);
    if (r && r.fejl) return { fejl: { ok: false, error: 'invalid-size', field: navn, note: 'width is a whole number from 200 to 3840, height from 200 to 4320, device_scale_factor from 0.5 to 4.' } };
    if (r) ind[navn] = r.v;
  }
  if ((ind.width == null) !== (ind.height == null)) {
    return { fejl: { ok: false, error: 'invalid-size', field: ind.width == null ? 'width' : 'height', note: 'width and height go together: pass both, or a preset.' } };
  }
  for (const navn of ['mobile', 'touch']) {
    if (p[navn] == null) continue;
    if (typeof p[navn] !== 'boolean') return { fejl: { ok: false, error: 'invalid-value', field: navn, note: `${navn} is true or false.` } };
    ind[navn] = p[navn];
  }
  if (ind.width != null) {
    if (ind.device_scale_factor == null) ind.device_scale_factor = 1;
    if (ind.mobile == null) ind.mobile = false;
    if (ind.touch == null) ind.touch = ind.mobile;
    if (ind.width * ind.device_scale_factor > EMU_LOFT.pixels || ind.height * ind.device_scale_factor > EMU_LOFT.pixels) {
      return { fejl: { ok: false, error: 'invalid-size', field: 'device_scale_factor', note: `width and height times device_scale_factor may be at most ${EMU_LOFT.pixels} device pixels each.` } };
    }
  } else if (ind.mobile != null || ind.device_scale_factor != null || ind.touch != null) {
    return { fejl: { ok: false, error: 'invalid-size', field: 'width', note: 'mobile, touch and device_scale_factor need a size: pass width and height, or a preset.' } };
  }
  if (p.user_agent != null) {
    const ua = String(p.user_agent);
    // En user agent rejser som en HTTP-header: ingen linjeskift eller styretegn, og ikke laengere end en rigtig.
    if (!ua.trim() || ua.length > EMU_LOFT.uaTegn || /[^\x20-\x7e]/.test(ua)) {
      return { fejl: { ok: false, error: 'invalid-user-agent', note: `user_agent is 1 to ${EMU_LOFT.uaTegn} printable ASCII characters, on one line.` } };
    }
    ind.user_agent = ua;
  }
  if (p.color_scheme != null) {
    if (p.color_scheme !== 'light' && p.color_scheme !== 'dark') return { fejl: { ok: false, error: 'invalid-value', field: 'color_scheme', note: 'color_scheme is "light" or "dark".' } };
    ind.color_scheme = p.color_scheme;
  }
  return { ind: Object.keys(ind).length ? ind : null };
}
// Sender direkte til Chrome med en kort frist: kaldes ogsaa INDE fra tilkoblingen, hvor cdpSend ville kalde tilkoblingen igen.
function emuSend(tabId, method, params, ms = EMU_LOFT.sendMs) {
  if (ms <= 0) return Promise.reject(new Error(`no time left for ${method}`));
  let ur;
  return Promise.race([
    medOptPlads(tabId, method, () => chrome.debugger.sendCommand({ tabId }, method, params), ms),   // #133 (review F11)
    new Promise((_ok, fejl) => { ur = setTimeout(() => fejl(new Error(`Chrome did not answer ${method} within ${ms / 1000} s`)), ms); }),
  ]).finally(() => clearTimeout(ur));
}
// Saetter HELE tilstanden: det, der ikke staar i ind, nulstilles. ind = {} nulstiller alt.
// budgetMs: et samlet loft for alle fire kald (bruges ved en ny tilkobling); uden det har hvert kald sin egen frist.
async function emuAnvend(tabId, ind, budgetMs = null) {
  const slut = budgetMs == null ? null : Date.now() + budgetMs;
  const ms = () => (slut == null ? EMU_LOFT.sendMs : Math.min(EMU_LOFT.sendMs, slut - Date.now()));
  if (ind.width != null) {
    await emuSend(tabId, 'Emulation.setDeviceMetricsOverride', { width: ind.width, height: ind.height, deviceScaleFactor: ind.device_scale_factor, mobile: ind.mobile === true }, ms());
  } else {
    await emuSend(tabId, 'Emulation.clearDeviceMetricsOverride', {}, ms());
  }
  await emuSend(tabId, 'Emulation.setTouchEmulationEnabled', ind.touch === true ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }, ms());
  await emuSend(tabId, 'Emulation.setUserAgentOverride', { userAgent: ind.user_agent || '' }, ms());   // tom = Chromes egen
  await emuSend(tabId, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: ind.color_scheme || '' }] }, ms());
}
async function emuSideMaal(tabId) {
  const r = await emuSend(tabId, 'Runtime.evaluate', { expression: '[innerWidth, innerHeight]', returnByValue: true }, 1000).catch(() => null);
  const v = r?.result?.value;
  return Array.isArray(v) && v.every(Number.isFinite) ? { width: v[0], height: v[1] } : null;
}
// Nulstil alt i Chrome - hvert kald for sig, saa ét, der fejler, ikke lader de andre staa.
function emuNulstil(tabId, ms = EMU_LOFT.sendMs) {
  return Promise.allSettled([
    emuSend(tabId, 'Emulation.clearDeviceMetricsOverride', {}, ms),
    emuSend(tabId, 'Emulation.setTouchEmulationEnabled', { enabled: false }, ms),
    emuSend(tabId, 'Emulation.setUserAgentOverride', { userAgent: '' }, ms),
    emuSend(tabId, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] }, ms),
  ]);
}
// Alt, der skriver til en fanes emulering (et kald, en nulstilling, at saette den paa igen), koerer i én raekkefoelge pr. fane.
// Review 30/11: to samtidige kald kunne ellers efterlade Chrome i en blanding, som hverken svarene eller tilstanden viste.
const emuKaeder = new Map();   // tabId -> den seneste skrivning
function emuKoe(tabId, fn) {
  const nu = (emuKaeder.get(tabId) || Promise.resolve()).then(fn, fn);
  const hale = nu.catch(() => {});
  emuKaeder.set(tabId, hale);
  hale.then(() => { if (emuKaeder.get(tabId) === hale) emuKaeder.delete(tabId); });
  return nu;
}
// Taelles op, hver gang brugeren standser alle agenter (emuRydAlle) - og pr. session, naar dens forbindelse slutter. Et kald,
// der ser taellingen skifte, mens det venter paa fanen eller debuggeren, saetter intet.
let emuRydGen = 0;
// Efter en NY tilkobling har Chrome glemt alt. Kaldes fra debuggerAttach og ventes paa, saa det naeste kald ser den rigtige side.
async function emuGenanvend(tabId) {
  return emuKoe(tabId, async () => {
    const ind = emulering.get(tabId);
    if (!ind) return;
    const slut = Date.now() + EMU_LOFT.genMs;
    try {
      await emuAnvend(tabId, ind, EMU_LOFT.genMs);
      if (emulering.get(tabId) === ind) { ind.applied = true; ind.forsoeg = 0; }
    } catch {
      // Halvt paa er vaerre end af: nulstil i resten af budgettet, og sig applied: false (naeste vaerktoej proever igen).
      ind.applied = false; ind.forsoeg = (ind.forsoeg || 0) + 1;
      await emuNulstil(tabId, Math.max(200, slut - Date.now()));
    }
    emuGem();
  });
}
// Debuggeren er koblet fra: Chrome har glemt tilsidesaettelserne. Tilstanden huskes, men er ikke paa lige nu.
function emuFrakoblet(tabId) {
  emuleringKlar.then(() => {   // ogsaa naar den gemte tilstand endnu ikke er laest
    const ind = emulering.get(tabId);
    if (ind && ind.applied !== false) { ind.applied = false; ind.forsoeg = 0; emuGem(); }
  });
}
// Nulstil en fanes emulering. send = false, naar fanen er lukket, eller debuggeren allerede er vaek (Chrome har selv ryddet).
// altid: send nulstillingen, ogsaa naar intet huskes (reset - en nulstilling, der engang loeb tør for tid, kan have ladet noget staa).
const emuUryddet = new Set();   // tabs where Chrome refused the last reset
async function emuRyd(tabId, send = true, altid = false, fejlet = null) {
  await emuleringKlar;   // en frisk service worker har maaske ikke laest den gemte tilstand endnu
  const havde = emulering.delete(tabId);
  if (havde) emuGem();
  if (send && (havde || altid)) {
    const udfald = await emuKoe(tabId, () => emuNulstil(tabId));   // er fanen vaek eller debuggeren koblet fra, fejler kaldene uden skade
    const navne = ['screen size', 'touch', 'user agent', 'color scheme'];
    // A detached debugger is no failure: Chrome has then dropped the overrides itself.
    udfald.forEach((u, i) => { if (fejlet && u.status === 'rejected' && !/not attached|detached|No tab with/i.test(String(u.reason?.message))) fejlet.push(navne[i]); });
  }
  return havde;
}
function emuRydSession(session) {
  session.emuRydGen = (session.emuRydGen || 0) + 1;   // et kald i gang for denne session saetter intet bagefter
  const egne = [...session.tabIds];   // som de er NU: sessionen kan vaere vaek, naar den gemte tilstand er laest
  emuleringKlar.then(() => { for (const tabId of egne) if (emulering.has(tabId)) emuRyd(tabId).catch(() => {}); });
}
function emuRydAlle() {
  emuRydGen++;   // et kald i gang saetter intet bagefter
  emuleringKlar.then(() => { for (const tabId of [...emulering.keys()]) emuRyd(tabId).catch(() => {}); });
}
function emuUd(ind) {
  if (!ind) return null;
  const ud = {};
  for (const k of ['width', 'height', 'device_scale_factor', 'mobile', 'touch', 'user_agent', 'color_scheme']) if (ind[k] != null) ud[k] = ind[k];
  if (ind.applied === false) ud.applied = false;
  return ud;
}

// ── 1.35: browser_pdf ───────────────────────────────────────────────────────────────────────────────────────────────
// Papirstoerrelser i tommer (bredde, hoejde), som Page.printToPDF vil have dem.
const PDF_PAPIR = { a4: [8.27, 11.69], letter: [8.5, 11], legal: [8.5, 14], a3: [11.69, 16.54] };
// fristMs ligger under serverens 30 s, saa svaret naar hjem. maksBase64 (ca. 24 MB PDF): hele filen rejser som ÉT svar
// gennem udvidelsens interne beskeder (Chromes loft er 64 MB) og videre til serveren. Et objekt, saa proeverne kan stille det.
const PDF_LOFT = { fristMs: 25000, maksBase64: 32 * 1024 * 1024 };

// ── #134 (1.35): browser_network - hvad bad siden om, og hvad kom tilbage ───────────────────────────────────────────────
// Oensket af arasmileska (27/11-2026): naar et klik «ikke goer noget», staar grunden som regel i et svar (en 4xx med en
// fejltekst, en valideringsfejl i JSON), der aldrig naar DOM'en. Vaerktoejet optager fanens kald i en ringbuffer og lader
// agenten laese dem med filtre.
//
// Rensningen, 3. udgave (to sikkerhedsreviews 30/11):
//  - KALDETS egen krop optages slet ikke. Det er dér, adgangskoder rejser, og agenten ved, hvad den selv sendte.
//  - Adresser og headere renses, NAAR DE OPTAGES - intet raat ligger i hukommelsen - og alt afkortes, FOER det renses.
//    Hvert moenster er lineaert: en side maa ikke kunne fryse udvidelsen med en lang adresse (maalt 30/11: 25 s foer).
//  - Navne deles i ord (camelCase, _ - .): sessionToken, newPassword, PHPSESSID, x-functions-key, verification_code.
//  - En vaerdi under et hemmeligt navn skjules. Eneste undtagelse: i et FEJLSVAR (status 400 og op, eller under error,
//    errors, detail …) vises en vaerdi, der laeses som en BESKED (flere ord), saa en valideringsfejl kan laeses
//    («password»: [«is too short»]). En vaerdi i ét ord skjules ogsaa dér.
//  - Et ekko af det indtastede skjules altid: et «value»/«input»/«rejectedValue» ved siden af et «name»/«field»/«loc»,
//    der naevner et hemmeligt navn - ogsaa naar det er flere ord (en adgangsfrase).
//  - Vaerdier med kendt form (JWT, Bearer/Basic/Token, kendte noegle-praefikser) skjules uanset navn, ogsaa inde i adresser.
//  - 4. udgave (tredje review): et ekko kan vaere et helt objekt (FastAPI's «input» med hele formularen, axios' «config»).
//    Under value/input/body/config/headers/request … vises derfor ingen besked, heller ikke i et fejlsvar; og en streng
//    med navn=vaerdi-par (en cookie-linje, Digest-felter) er aldrig en besked.
//  - Det, der gemmes, KOPIERES: V8 lader ellers et udsnit paa 500 tegn holde hele den raa streng i live (maalt: 205 MB).
// Rensningen gaar paa NAVN og FORM. En hemmelighed under et andet navn fanges ikke, og svaret siger det. Den er et net mod
// uheld, ikke en mur: browser_get_cookies, browser_get_local_storage og browser_execute_script svarer det, de bliver bedt om.
//  - 5. udgave (fjerde review): en besked direkte under et hemmeligt navn vises kun under et fejl-navn; efter status alene
//    kun som element i en liste. Et objekt under session/auth/authorization viser kun det, der beskriver. Og
//    browser_wait_for_network renser sit svar efter de samme regler.
const NET_LOFT = { poster: 500, urlRaa: 8000, urlTegn: 2000, bodyTegn: 20000, bodyRaaMaks: 400000, bodyIds: 5, headerNavn: 100, headerRaa: 4000,
  headerVaerdi: 500, headere: 60, headereIAlt: 6000, headereRaaIAlt: 16000, laes: 100, laesStandard: 50, laesMedHeadere: 25, bodyVentMs: 4000, prSession: 2, iAlt: 8, tomgangMs: 10 * 60 * 1000 };
const NET_SKJULT = 'REDACTED';
// Lookbehind i stedet for \b: «eyJaaaa-eyJaaaa-…» gav ellers et forsoeg pr. bindestreg (kvadratisk).
const NET_JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
// The word alone is not a header: «Basic subscription (49 kr/md)» and «Remove Basic headphones, black» are text. A token after it has a digit or one of + / = _ ~
// (every real one does, and base64 ends in = or has a digit), or is 16 characters or more. The look-ahead is the whole difference to the old form (round 4, P2).
const NET_BEARER = /\b(Bearer|Basic|Negotiate|NTLM)\s+(?=[A-Za-z0-9._~+/=-]*[0-9+/=_~]|[A-Za-z0-9._~+/=-]{16})[A-Za-z0-9._~+/=-]{8,}/gi;
const NET_TOKEN_SKEMA = /\bToken\s+[A-Za-z0-9._~+/=-]{8,}/g;
const NET_KENDT_NOEGLE = /(?<![A-Za-z0-9_-])(?:sk_(?:live|test)_[A-Za-z0-9]{10,}|rk_(?:live|test)_[A-Za-z0-9]{10,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{15,}|hf_[A-Za-z0-9]{20,}|ya29\.[A-Za-z0-9_-]{20,})/g;
// (Citationstegn i moenstrene her skrives \x22 og \x27: husets streng-vagt laeser ellers resten af filen som én streng.)
const NET_ADRESSE_I_TEKST = /[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s\x22\x27<>\\]{1,4000}/g;
const NET_ORD_STAERKE = new Set(['token', 'secret', 'password', 'passwd', 'passphrase', 'passcode', 'cookie', 'credential', 'signature', 'jwt',
  'bearer', 'authorization', 'csrf', 'xsrf', 'mnemonic', 'verifier', 'iban', 'ssn', 'cpr']);
// Navne, hvor et OBJEKT som vaerdi er almindeligt og uskyldigt ({"authorization":{"status":"declined"}}, {"session":{"user":…}}):
// vaerdien skjules, naar den er en tekst eller et tal, men et objekt gennemgaas navn for navn.
const NET_OBJEKT_OK = new Set(['authorization', 'auth', 'session']);
// Inde i saadan et objekt vises kun det, der BESKRIVER; alt andet (code, ticket, nonce, state, id, value, header …) skjules.
const NET_GAAET_VIS = new Set(['status', 'reason', 'type', 'scheme', 'method', 'provider', 'message', 'error', 'description', 'name', 'valid', 'active',
  'enabled', 'role', 'scope', 'email', 'username', 'login', 'strategy', 'kind', 'mode']);
const NET_GAAET_NORMALT = new Set(['user', 'profile', 'account', 'customer', 'organization', 'team', 'cart', 'order', 'item', 'basket', 'preference', 'setting']);
// Ord, der ogsaa beskriver i et gennemgaaet objekt: betalingssvar (decline_code, amount), fejl (error_description, attempts_left),
// sessioners indstillinger (locale, idle_minutes) og kortets synlige dele (brand, bank, bin, exp_month, last4).
const NET_GAAET_EKSTRA = new Set(['description', 'reason', 'decline', 'amount', 'currency', 'attempt', 'left', 'remaining', 'locale', 'minute', 'second', 'hour',
  'day', 'timeout', 'brand', 'bank', 'bin', 'exp', 'month', 'year', 'last', 'country', 'network', 'outcome', 'risk', 'price', 'sku', 'quantity', 'redirect']);
// Sammenskrevne navne: authtoken, phpsessid, jsessionid, apikey …
const NET_ENDELSER = ['token', 'secret', 'password', 'passwd', 'apikey', 'sessid', 'sessionid', 'privatekey', 'accesskey', 'secretkey', 'authkey', 'cookie', 'cardnumber',
  'otpcode', 'smscode', 'authcode', 'mfacode', 'pincode', 'totpcode', 'passcode'];
const NET_ORD_SVAGE = new Set(['auth', 'sid', 'sig', 'pwd', 'pass', 'pin', 'otp', 'session', 'assertion', 'samlresponse', 'samlrequest', 'cvc', 'cvv']);
// Et navn, der BESKRIVER en hemmelighed, er ikke en: passwordPolicy, tokenType, cookieConsent, signatureAlgorithm.
const NET_BESKRIVER = new Set(['algorithm', 'type', 'policy', 'count', 'expiry', 'expire', 'expiration', 'url', 'uri', 'endpoint', 'name', 'length', 'format',
  'version', 'enabled', 'required', 'ttl', 'lifetime', 'hint', 'strength', 'rule', 'error', 'message', 'status', 'valid', 'invalid', 'consent', 'prefix',
  'header', 'limit', 'usage', 'total', 'max', 'min']);
const NET_NOEGLE_UFARLIG = new Set(['public', 'primary', 'sort', 'partition', 'cache', 'foreign', 'row', 'order', 'group', 'lookup', 'object', 'idempotency',
  'storage', 'translation', 'error', 'message', 'websocket']);
const NET_KODE_FORAN = new Set(['verification', 'verify', 'otp', 'mfa', 'recovery', 'backup', 'auth', 'authorization', 'security', 'sms', 'pin', 'access',
  'reset', 'confirmation', 'confirm', 'activation', 'login', 'totp', 'invite', 'magic', '2fa', 'one', 'onetime', 'email', 'device', 'factor', 'pairing']);
const NET_TALNAVN = /(pin|otp|passcode|password|pwd|cvc|cvv|code|cardnumber|ssn|cpr|iban|secret|token)$/;
// Flertal af kode-ord er stadig koder (backup_codes, otps, pins) - men ikke af token (total_tokens er et antal).
const NET_TALNAVN_FLERTAL = /(pin|otp|passcode|code)s$/;
const NET_KODE_BESKRIVER = new Set(['status', 'error', 'country', 'response', 'level', 'template', 'reason', 'type', 'result', 'exit', 'http', 'return',
  'language', 'currency', 'region', 'area', 'postal', 'zip', 'product', 'color', 'colour', 'format', 'category', 'class', 'tax']);
const NET_FELTNOEGLER = new Set(['name', 'key', 'field', 'fieldname', 'param', 'parameter', 'loc', 'path', 'property', 'propertypath', 'pointer', 'source', 'attribute', 'label', 'instancepath', 'datapath']);
const NET_VAERDINOEGLER = new Set(['value', 'input', 'rejectedvalue', 'rejected', 'given', 'received', 'actual', 'val', 'originalvalue', 'oldvalue', 'newvalue']);
// Under disse navne ligger det, der blev SENDT (et ekko af hele formularen, en fejl med kaldets egne headere): dér er en
// vaerdi under et hemmeligt navn aldrig en besked. «data» er med vilje ikke med: {"data":{"errors":{"password":["…"]}}}.
const NET_EKKO_UNDER = new Set(['input', 'value', 'rejectedvalue', 'originalvalue', 'target', 'body', 'config', 'header', 'request', 'param',
  'payload', 'form', 'cookie', 'variable', 'original', 'instance', 'submitted', 'old', 'formdata', 'requestbody', 'credential', 'arg', 'record', 'meta']);
// Under disse navne staar fejlbeskeder, ogsaa i et svar med status 200 (GraphQL, «200 med errors»).
// (Navnene i de fire saet herunder staar, som netNavnDele goer dem: smaa bogstaver, sat sammen, flertals-s fjernet.)
const NET_FEJLNAVNE = new Set(['error', 'detail', 'violation', 'fielderror', 'validationerror', 'validation', 'problem', 'issue',
  'failure', 'invalidparam', 'nonfielderror']);
// navn=vaerdi uden citationstegn i en header eller en tekstlinje: «X-Debug: token=abc; user=1».
const NET_PAR_I_TEKST = /(?<![\w.\-])([A-Za-z_.][\w.\-]{1,60})=(\x22[^\x22\r\n]{0,500}\x22|[^\s;,&\x22\x27<>\x60]{1,500})/g;
// «cookie: a=1; b=2» midt i en fejlside: hele resten af linjen er cookies, uanset hvad de hedder.
// (Kun naar der staar et navn=vaerdi: «Fortune Cookie: chocolate chip» og «Cookie: we use small text files» er tekst.)
const NET_COOKIE_LINJE = /\b((?:set-)?cookie\s*[:=]\s*)([^\r\n<=]{1,200}=[^\r\n<]{0,4000})/gi;
const NET_STI_NOEGLEORD = /^(reset|reset-password|password-reset|verify|verification|confirm|confirmation|activate|activation|invite|invitation|magic|magic-link|token|unsubscribe|recover|recovery)$/i;
// browser_snapshot (1.37, row 2.5a) looks for these same shapes in a value, a name, an address and a selector, in the page (see SNAPSHOT_NOEGLEFORMER: the text is seen
// whole, before it is cut), and then hands every text it keeps to netRensFritekst (snapshotEfterpas), so what this reader hides the map does not hand out either. The two
// shapes that have no constant above are made here, from this reader's own rules: a password in an address (the user may be empty: redis://:kode@host) and a segment of
// 12 or more characters without a dot after one of the words of NET_STI_NOEGLEORD (the word list is that constant's own source, so a word added there is added here).
const NET_BRUGER_KODE = /[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s\/?#@:]{0,256}:[^\s\/?#@]{1,256}@/;
const NET_STI_LED = new RegExp('(?:^|/)(?:' + NET_STI_NOEGLEORD.source.replace(/^\^\(|\)\$$/g, '') + ')/[^/?#.\\s]{12,}(?![^/?#\\s])', 'i');

function netNavnDele(navn) {
  const dele = String(navn == null ? '' : navn).slice(0, 200)
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')    // OTPCode -> OTP Code, APIKey -> API Key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')       // sessionToken -> session Token
    .replace(/([A-Za-z])([0-9])/g, '$1 $2')       // password1 -> password 1, token2 -> token 2
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    // tokens -> token, codes -> code - men ikke status, alias, analysis, address (et s efter s, u, o, i eller a er sjaeldent et flertal)
    .map((d) => (d.length >= 4 && /[^suoia]s$/.test(d) ? d.slice(0, -1) : d));
  // Et nummer eller versionsled til sidst (password1, apiKey2, x-api-key-v2) aendrer ikke, hvad navnet er.
  while (dele.length > 1 && /^(v?\d+|v)$/.test(dele[dele.length - 1])) dele.pop();
  return dele;
}
// iAdresse: i en adresse eller en formular er ogsaa ?code=… og ?key=… hemmelige; i et JSON-svar er «code» en fejlkode.
function netHemmeligtNavn(navn, iAdresse = false) {
  const dele = netNavnDele(navn);
  if (!dele.length) return false;
  const sidst = dele[dele.length - 1], samlet = dele.join('');
  if (dele.length >= 2 && NET_BESKRIVER.has(sidst)) return false;
  // Hele navnet sat sammen: SAMLResponse deles i saml + response, men er ét ord i listen (5. udgave: regression i 4.).
  if (NET_ORD_SVAGE.has(samlet) || NET_ORD_STAERKE.has(samlet)) return true;
  if (dele.some((d) => NET_ORD_STAERKE.has(d) || NET_ENDELSER.some((e) => d.length > e.length && d.endsWith(e)) || NET_ENDELSER.includes(d))) return true;
  if (NET_ORD_SVAGE.has(sidst)) return true;
  const foer = dele.length >= 2 ? dele[dele.length - 2] : null;
  if (sidst === 'key' && foer && !NET_NOEGLE_UFARLIG.has(foer)) return true;          // api_key, x-functions-key, masterKey
  if (sidst === 'id' && foer === 'session') return true;
  if (sidst === 'number' && foer === 'card') return true;
  if (sidst === 'phrase' && dele.includes('seed')) return true;
  // verification_code, mfa_code, oneTimeCode - kodeordet skal staa LIGE foran: email_status_code og device_error_code er fejlkoder.
  // magic_link_code og mfa_setup_code tæller (et kodeord tidligere i navnet); email_status_code og device_error_code er fejlkoder.
  if (sidst === 'code' && foer && !NET_KODE_BESKRIVER.has(foer) && dele.slice(0, -1).some((d) => NET_KODE_FORAN.has(d))) return true;
  return iAdresse && (samlet === 'key' || samlet === 'code');
}
// V8 gemmer et udsnit som en henvisning til HELE den oprindelige streng. Uden en kopi holder en gemt vaerdi paa 500 tegn
// en raa header paa 200.000 i live (maalt i tredje review: 500 kald = 205 MB) - og med den alt det, der skulle vaere skaaret vaek.
function netKopi(s) { return typeof s === 'string' && s.length ? (' ' + s).slice(1) : s; }
// Kun form: JWT, Bearer/Basic/Token og kendte noegle-praefikser.
function netRensForm(tekst) {
  return String(tekst).replace(NET_JWT, NET_SKJULT).replace(NET_BEARER, (_m, type) => type + ' ' + NET_SKJULT)
    .replace(NET_TOKEN_SKEMA, 'Token ' + NET_SKJULT).replace(NET_KENDT_NOEGLE, NET_SKJULT);
}
// Form OG adresser, der staar inde i teksten («next»: "https://…?access_token=…", postgres://bruger:kode@…).
function netRensVaerdi(tekst, dybde = 0) {
  const s = String(tekst);
  return netRensForm(dybde < 2 && s.includes('://') ? s.replace(NET_ADRESSE_I_TEKST, (u) => netRensUrl(u, dybde + 1)) : s);
}
// En besked til et menneske: flere ord. «is too short» ja; «hunter2» nej. Den vises aldrig raat: se netSkjulAlt.
function netBeskedAgtig(s) {
  if (typeof s !== 'string' || s.length > 2000) return false;
  const t = s.trim();
  // En cookie-linje («sid=abc; csrftoken=xyz») og Digest-felter («username="bo", response="…"») har ogsaa flere ord.
  // Et navn=vaerdi-par goer derfor teksten til data, ikke en besked. («must be >= 8» har et mellemrum efter tegnet.)
  if (/[^\s=<>!]=[^\s=]/.test(t)) return false;
  return /\s/.test(t) && (t.match(/\p{L}{2,}/gu) || []).length >= 2;
}
function netRensPar(tekst) {
  return String(tekst).replace(NET_PAR_I_TEKST, (m, navn, vaerdi, ved, hele) => (netHemmeligtNavn(navn, ved > 0 && (hele[ved - 1] === '?' || hele[ved - 1] === '&')) ? navn + '=' + (vaerdi[0] === '\x22' ? '\x22' + NET_SKJULT + '\x22' : NET_SKJULT) : m));
}
// «a=1&token=x» eller «a=1;token=x»: navnene bliver staaende, saa agenten kan se, HVAD der blev skjult.
function netRensParametre(raa, dybde = 0) {
  return String(raa).split(/([&;])/).map((par) => {
    if (par === '&' || par === ';') return par;
    const i = par.indexOf('=');
    if (i < 0) return netRensForm(par);
    let navn = par.slice(0, i);
    try { navn = decodeURIComponent(navn.replace(/\+/g, ' ')); } catch { /* raat navn */ }
    if (netHemmeligtNavn(navn, true)) return par.slice(0, i + 1) + NET_SKJULT;
    let vaerdi = par.slice(i + 1);
    try { vaerdi = decodeURIComponent(vaerdi.replace(/\+/g, ' ')); } catch { /* raa vaerdi */ }
    if (netRensVaerdi(vaerdi, dybde) !== vaerdi) return par.slice(0, i + 1) + NET_SKJULT;
    // ?filter={"token":"…"}: JSON i en parameter renses som JSON; aendrer det noget, skjules hele vaerdien.
    const t = vaerdi.trim();
    if (dybde < 2 && /^[\[{]/.test(t) && /[\]}]$/.test(t)) { try { if (JSON.stringify(netRensJson(JSON.parse(t), 1)) !== JSON.stringify(JSON.parse(t))) return par.slice(0, i + 1) + NET_SKJULT; } catch { /* ikke JSON */ } }
    // ?next=/cb?code=… · #returnTo=dashboard?invite_token=… · ?next=%3Fcode%3D…: en adresse med egne parametre.
    if (dybde < 2 && /[?#][^\s]*=/.test(t) && netRensUrl(t, dybde + 1) !== t) return par.slice(0, i + 1) + NET_SKJULT;
    return par;
  }).join('');
}
// loft: false for en adresse inde i en krop (den skal ikke afkortes; kroppen har sit eget loft).
function netRensUrl(url, dybde = 0, loft = true) {
  let s = String(url == null ? '' : url);
  if (/^data:/i.test(s)) return netKopi(s.slice(0, 80) + (s.length > 80 ? '…' : ''));
  const forLang = loft && s.length > NET_LOFT.urlRaa;
  if (forLang) s = s.slice(0, NET_LOFT.urlRaa);   // afkortes FOER rensningen
  s = s.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)@/i, (_m, skema) => skema + NET_SKJULT + '@');   // bruger:kode@vaert - til det SIDSTE @ (koden kan selv rumme et)
  const h = s.indexOf('#');
  const hale = h >= 0 ? s.slice(h + 1) : null;
  if (h >= 0) s = s.slice(0, h);
  const q = s.indexOf('?');
  const stiDel = (sti) => {
    // «;jsessionid=…», et led efter /reset/ eller /verify/ (et engangslink), og vaerdier med kendt form.
    const led = sti.split('/');
    for (let i = 1; i < led.length; i++) if (NET_STI_NOEGLEORD.test(led[i - 1]) && led[i].length >= 12 && !/[.]/.test(led[i])) led[i] = NET_SKJULT;
    return netRensForm(led.join('/').replace(/;([^=;/?#]+)=([^;/?#]*)/g, (m, navn) => (netHemmeligtNavn(navn, true) ? `;${navn}=${NET_SKJULT}` : m)));
  };
  s = q >= 0 ? stiDel(s.slice(0, q)) + '?' + netRensParametre(s.slice(q + 1), dybde) : stiDel(s);
  if (hale != null) {   // #access_token=… · #/reset/<link> · #/callback?code=… (en rute med sine egne parametre)
    const hq = hale.indexOf('?');
    // (#access_token=…&state=/dash?tab=2 er parametre hele vejen: et = foer ?-tegnet afgoer det.)
    s += '#' + (hq >= 0 && !hale.slice(0, hq).includes('=') ? stiDel(hale.slice(0, hq)) + '?' + netRensParametre(hale.slice(hq + 1), dybde)
      : hale.includes('=') ? netRensParametre(hale, dybde) : stiDel(hale));
  }
  return netKopi(loft && (s.length > NET_LOFT.urlTegn || forLang) ? s.slice(0, NET_LOFT.urlTegn) + '…' : s);
}
const NET_ADRESSE_HEADER = /^(location|referer|referrer|content-location|origin|link)$/i;
function netRensHeaders(headers) {
  const ud = {};
  let n = 0, gemt = 0, raat = 0;
  for (const [raaNavn, raa] of Object.entries(headers || {})) {
    // Tre lofter: antal, raa tegn (arbejdet med at rense dem) og gemte tegn (hukommelsen) - 500 kald med 60 lange headere
    // hver maa hverken optage service workeren eller fylde dens hukommelse.
    if (++n > NET_LOFT.headere || gemt > NET_LOFT.headereIAlt || raat > NET_LOFT.headereRaaIAlt) { ud['(more headers)'] = `${Object.keys(headers).length - n + 1} not shown`; break; }
    const navn = netKopi(String(raaNavn).slice(0, NET_LOFT.headerNavn));
    gemt += navn.length;
    // CORS-headere er ikke hemmelige, selv om «credentials» staar i navnet - og de er, hvad en CORS-fejl skal laeses paa.
    if (!/^access-control-/i.test(navn) && (/^(authorization|proxy-authorization|cookie|set-cookie)$/i.test(navn) || netHemmeligtNavn(navn))) { ud[navn] = NET_SKJULT; continue; }
    let v = String(raa == null ? '' : raa).slice(0, NET_LOFT.headerRaa);   // afkortes FOER rensningen
    raat += v.length;
    // Location og Referer baerer hele adresser, ogsaa relative: ?code=…, #access_token=…. Refresh: «0; URL=/cb?token=…».
    if (NET_ADRESSE_HEADER.test(navn) && !/\s/.test(v.trim()) && !v.includes('://')) v = netRensUrl(v);
    else if (/^refresh$/i.test(navn)) v = v.replace(/(url\s*=\s*)(\S+)/i, (_m, foran, u) => foran + netRensUrl(u));
    // Link: </cb?code=…>; rel="next" - hver adresse i vinkler renses som en adresse, ogsaa en relativ.
    else if (/^link$/i.test(navn)) v = netRensPar(netRensForm(v.replace(/<([^<>\s]{1,4000})>/g, (_m, u) => '<' + netRensUrl(u) + '>')));
    else v = netRensPar(netRensVaerdi(v));
    ud[navn] = netKopi(v.length > NET_LOFT.headerVaerdi ? v.slice(0, NET_LOFT.headerVaerdi) + '…' : v);
    gemt += ud[navn].length;
  }
  return ud;
}
// Navnet, som tal-reglen ser det: smaa bogstaver uden tegn og uden et nummer til sidst (cvv2, pin1, token2) - men MED
// flertals-s, saa et antal (total_tokens) ikke skjules.
function netTalNavn(k) {
  const r = String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
  return [r.replace(/\d+$/, ''), r.replace(/v\d+$/, '')].some((n) => NET_TALNAVN.test(n) || NET_TALNAVN_FLERTAL.test(n));   // cvv2, ssn_v2
}
// Et navn, der BESKRIVER (expires_in, created_at, count, total …): et tal under det er ikke en hemmelighed.
function netBeskrivendeNavn(k) {
  const dele = netNavnDele(k);
  return dele.some((d) => NET_BESKRIVER.has(d) || NET_FEJLNAVNE.has(d) || NET_GAAET_VIS.has(d) || NET_GAAET_EKSTRA.has(d)) || /^(expir|created|updated|issued|last)/.test(dele.join(''));
}
// Under et hemmeligt navn: alt skjules i dybden. tal gaelder vaerdien selv og dens liste; inde i et objekt afgoer hvert
// barns eget navn, om dets tal skjules ({"token":{"expires_in":3600}} beholder 3600).
// besked: false = ingen besked vises · true = en vaerdi, der laeses som en besked, vises · 'liste' = kun som element i en liste.
function netSkjulAlt(v, tal, besked = false, dybde = 0, iListe = false) {
  if (dybde > 60) return NET_SKJULT;
  if (typeof v === 'string') return v === '' ? v : (besked === true || (besked === 'liste' && iListe)) && netBeskedAgtig(v) ? netRensVaerdi(v) : NET_SKJULT;   // en adresse i beskeden renses stadig
  if (typeof v === 'number') return tal ? NET_SKJULT : v;
  if (Array.isArray(v)) return v.map((e) => netSkjulAlt(e, tal, besked, dybde + 1, true));
  if (v && typeof v === 'object') {
    const ud = {};
    for (const [k, e] of Object.entries(v)) {
      const l = netNavnDele(k).join('');
      // Et ekko af det indtastede er aldrig en besked, ogsaa inde i en fejl (Mongoose: errors.password.value).
      const sendt = NET_VAERDINOEGLER.has(l) || NET_EKKO_UNDER.has(l);
      // Tal: barnet arver forælderens regel ({"pin":{"new":482910}}), medmindre dets navn beskriver ({"token":{"expires_in":3600}}).
      const barnTal = (tal && !netBeskrivendeNavn(k)) || netTalNavn(k) || NET_VAERDINOEGLER.has(l);
      // Et objekt i en liste er stadig «i en liste»: Djangos {"password":[{"message":"…","code":"…"}]}.
      ud[k] = netSkjulAlt(e, barnTal, sendt ? false : besked, dybde + 1, iListe && !sendt);
    }
    return ud;
  }
  return v;
}
// Naevner et felt-navn ved siden af («name», «field», «loc», «path», «source» …) noget hemmeligt?
// (En overskrift som «Tokens used» eller «Sessions» i et diagram er ikke et felt: et felt-navn har ingen mellemrum, og det
// skal staa under et felt-noegleord. Objekter i en liste - valibot's path: [{ key }] - taeller kun under «path».)
function netNaevnerHemmeligt(x, objOk = false) {
  const tekst = (t) => typeof t === 'string' && t.length <= 300 && !/\s/.test(t) && netHemmeligtNavn(t, true);
  if (typeof x === 'string') return tekst(x);
  if (Array.isArray(x)) return x.length <= 20 && x.some((e) => tekst(e) || (objOk && e && typeof e === 'object' && !Array.isArray(e) && (tekst(e.key) || tekst(e.name))));
  return Boolean(x && typeof x === 'object' && (tekst(x.pointer) || tekst(x.parameter) || tekst(x.field) || tekst(x.path)));   // JSON:API: source: { pointer }
}
// En tekst i et svar: cookie-linjer, "navn": "vaerdi" inde i teksten (graphql-js skriver det indtastede ind i sin besked),
// adresser, former og navn=vaerdi uden anfoerselstegn.
function netRensStreng(x, beskederOk = false) {
  let s = String(x);
  if (s.length < 4) return s;
  if (/cookie/i.test(s)) s = s.replace(NET_COOKIE_LINJE, (_m, foran) => foran + NET_SKJULT);
  if (/[\x22\x27]/.test(s) || s.includes('&quot;')) s = netRensNavnPar(s, beskederOk);
  return netRensPar(netRensVaerdi(s));
}
// fejl: hvor staar vi? false = et almindeligt svar · 'status' = et fejlsvar efter sin status (400 og op) · 'navn' = under et
// fejl-navn (error, errors, detail …) · 'ekko' = i det, der blev SENDT (input, body, config, headers …), og det klaeber i dybden.
// En besked under et hemmeligt navn vises kun i 'navn' - og i 'status' kun som element i en liste ("password": ["is too
// short"]): en tekst direkte under navnet kan lige saa godt vaere en adgangsfrase.
// gaaet: vi staar inde i et objekt under «session»/«auth»/«authorization», som gennemgaas navn for navn.
// Naevner beskeden navnets eget hemmelige ord som et ord («Password fields didn't match.» under «password»)?
function netNaevnerSitNavn(tekst, navn) {
  const ord = netNavnDele(navn).filter((d) => NET_ORD_STAERKE.has(d) || NET_ORD_SVAGE.has(d) || NET_ENDELSER.some((e) => d.endsWith(e)));
  const smaa = String(tekst).toLowerCase();
  return ord.some((d) => new RegExp('(?:^|[^a-z0-9])' + d + 's?(?:[^a-z0-9]|$)').test(smaa));
}
function netRensJson(x, dybde = 0, fejl = false, gaaet = false) {
  if (fejl === true) fejl = 'navn';
  if (dybde > 60) return NET_SKJULT;   // dybere end noget aerligt svar
  if (Array.isArray(x)) {
    // ["Authorization", "…"] og ["token", "…"]: et navn og dets vaerdi som par. (Kun et rent navn: Springs
    // ["Size.userDto.password","Size"] er to fejlkoder.)
    if (x.length === 2 && typeof x[0] === 'string' && /^[A-Za-z][\w-]{0,60}$/.test(x[0]) && (typeof x[1] === 'string' || typeof x[1] === 'number') && netNaevnerHemmeligt(x[0])) {
      return [x[0], x[1] === '' ? '' : NET_SKJULT];
    }
    return x.map((v) => netRensJson(v, dybde + 1, fejl, gaaet));
  }
  if (x && typeof x === 'object') {
    const noegler = Object.keys(x);
    const lavt = noegler.map((k) => netNavnDele(k).join(''));
    // Et ekko: {"field":"password","rejectedValue":"hunter2"}, {"loc":["body","password"],"input":"…"}, {"name":"Cookie","value":"…"}.
    const ekko = noegler.some((k, i) => NET_FELTNOEGLER.has(lavt[i]) && netNaevnerHemmeligt(x[k], lavt[i] === 'path'));
    // ajv: {"instancePath":"/password","data":"…"} - «data» er kun et ekko ved siden af ajv's egen sti.
    const ekkoData = noegler.some((k, i) => (lavt[i] === 'instancepath' || lavt[i] === 'datapath') && netNaevnerHemmeligt(x[k]));
    // {"access":"…","refresh":"…"} er et token-par, selv om ingen af navnene siger det.
    const tokenPar = lavt.includes('access') && lavt.includes('refresh');
    const ud = {};
    noegler.forEach((k, i) => {
      const v = x[k], l = lavt[i];
      const erObjekt = v && typeof v === 'object';
      const videre = fejl === 'ekko' || NET_EKKO_UNDER.has(l) ? 'ekko' : NET_FEJLNAVNE.has(l) ? 'navn' : fejl;
      // Et ekko er aldrig en besked - heller ikke naar vaerdien ligger et lag nede (Yup: path ved siden af params.originalValue).
      if ((ekko && NET_VAERDINOEGLER.has(l)) || (ekkoData && l === 'data')) ud[k] = netSkjulAlt(v, true, false);
      // (Felt-navnet selv - Stripe's {"param":"cvc"} - skjules ikke: det er det, agenten skal se.)
      else if (ekko && NET_EKKO_UNDER.has(l) && !NET_FELTNOEGLER.has(String(k).toLowerCase())) ud[k] = netSkjulAlt(v, false, false);   // «param» staar, «params» (Yup) er ekko
      else if (tokenPar && (l === 'access' || l === 'refresh')) ud[k] = netSkjulAlt(v, false, false);
      else if (gaaet && !netHemmeligtNavn(k)) {
        // Inde i et gennemgaaet objekt vises kun det, der BESKRIVER (status, reason, error_description, amount, expires …);
        // alt andet skjules - ogsaa i lister ({"auth":{"keys":["…"]}}).
        const vis = netBeskrivendeNavn(k) && l !== 'header';
        const gaaVidere = !NET_GAAET_NORMALT.has(l);
        if (erObjekt && !Array.isArray(v)) ud[k] = netRensJson(v, dybde + 1, videre, gaaVidere);   // user, profile, cart … laeses som altid
        else if (Array.isArray(v)) ud[k] = v.map((e) => (e && typeof e === 'object' && !Array.isArray(e) ? netRensJson(e, dybde + 2, videre, gaaVidere) : vis ? netRensJson(e, dybde + 2, videre) : netSkjulAlt(e, true, false)));
        else if (vis || typeof v === 'boolean' || v == null) ud[k] = netRensJson(v, dybde + 1, videre);
        else ud[k] = netSkjulAlt(v, true, false);
      } else if (netHemmeligtNavn(k)) {
        const dele = netNavnDele(k);
        // {"authorization":{"status":"declined"}}, {"session":{"user":…}}: objektet gennemgaas navn for navn - men kun naar
        // «session»/«auth» er det ENESTE hemmelige i navnet (tokenAuth og secretSession skjules helt).
        if (erObjekt && !Array.isArray(v) && NET_OBJEKT_OK.has(dele[dele.length - 1]) && !netHemmeligtNavn(dele.slice(0, -1).join('_'))) ud[k] = netRensJson(v, dybde + 1, videre, true);
        // Efter status alene: en tekst direkte under navnet vises, naar den laeses som en besked OG naevner navnets eget
        // hemmelige ord - DRF's {"password":"Password fields didn't match."}, {"token":"Token has expired"}. En adgangsfrase
        // naevner sjaeldent sit eget feltnavn; det er den rest, vi godtager.
        else if (fejl === 'status' && typeof v === 'string' && !NET_EKKO_UNDER.has(l) && netBeskedAgtig(v) && netNaevnerSitNavn(v, k)) ud[k] = netRensVaerdi(v);
        else ud[k] = netSkjulAlt(v, netTalNavn(k), NET_EKKO_UNDER.has(l) ? false : fejl === 'navn' ? true : fejl === 'status' ? 'liste' : false);
      } else ud[k] = netRensJson(v, dybde + 1, videre);
    });
    return ud;
  }
  if (typeof x === 'string') {
    // JSON i en streng («d»: "{\"access_token\":…}", axios' config.data) renses som JSON.
    const t = x.trim();
    if (dybde < 8 && t.length > 1 && t.length <= NET_LOFT.bodyRaaMaks && /^[\[{]/.test(t) && /[\]}]$/.test(t)) { try { return JSON.stringify(netRensJson(JSON.parse(t), dybde + 1, fejl)); } catch { /* ikke JSON */ } }
    // En relativ adresse med parametre: "/auth/callback?code=…", "cb?code=…", "?code=…" (uden loft: det er ikke et kalds adresse).
    if (!/\s/.test(t) && /[?#][^\s]*=/.test(t) && t.length <= NET_LOFT.urlRaa) { const ren = netRensUrl(t, 0, false); return ren === t ? x : ren; }
    return netRensStreng(x);
  }
  return x;
}
// Fri tekst, HTML, XML, YAML og JSON, der ikke kan laeses: renses paa navn, hvor et navn kan ses, og ellers paa form.
// "navn": "vaerdi" i en tekst - i de staveformer, den findes i.
function netRensNavnPar(tekst, beskederOk = false) {
  let s = String(tekst);
  const skjul = (navn, vaerdi) => netHemmeligtNavn(navn) && vaerdi !== '' && !(beskederOk && netBeskedAgtig(vaerdi));
  // "navn": "vaerdi" · navn = 'vaerdi' · 'navn' => 'vaerdi' (PHP, Ruby)
  s = s.replace(/([\x22\x27]?)([A-Za-z_][\w.\-\[\]]{1,60})\1(\s*(?:=>|[:=])\s*)([\x22\x27])((?:\\.|(?!\4)[^\\]){0,4000})\4/g,
    (m, q1, navn, skille, q2, vaerdi) => (skjul(navn, vaerdi) ? `${q1}${navn}${q1}${skille}${q2}${NET_SKJULT}${q2}` : m));
  // \"navn\":\"vaerdi\" - JSON, der er skrevet ind i en side som tekst (fx Next.js' data til server-komponenter)
  s = s.replace(/\\\x22([A-Za-z_][\w.\-]{1,60})\\\x22(\s*:\s*)\\\x22([^\x22\\]{0,4000})\\\x22/g,
    (m, navn, skille, vaerdi) => (skjul(navn, vaerdi) ? `\\\x22${navn}\\\x22${skille}\\\x22${NET_SKJULT}\\\x22` : m));
  // &quot;navn&quot;:&quot;vaerdi&quot; - JSON i en HTML-attribut (Inertia's data-page)
  s = s.replace(/&quot;([A-Za-z_][\w.\-]{1,60})&quot;(\s*:\s*)&quot;((?:(?!&quot;)[^\x22<>]){0,4000})&quot;/g,
    (m, navn, skille, vaerdi) => (skjul(navn, vaerdi) ? `&quot;${navn}&quot;${skille}&quot;${NET_SKJULT}&quot;` : m));
  return s;
}
function netRensFritekst(tekst, beskederOk = false) {
  let s = String(tekst);
  const skjul = (navn, vaerdi) => netHemmeligtNavn(navn) && vaerdi !== '' && !(beskederOk && netBeskedAgtig(vaerdi));
  // «cookie: a=1; b=2» i en fejlside: resten af linjen er cookies, uanset hvad de hedder.
  s = s.replace(NET_COOKIE_LINJE, (_m, foran) => foran + NET_SKJULT);
  s = netRensNavnPar(s, beskederOk);
  // <password>vaerdi</password> · <AccessToken expires="3600">vaerdi</AccessToken> · <wsse:Password Type="…">vaerdi</wsse:Password>
  s = s.replace(/<([A-Za-z_][\w.\-:]{1,60})(\s[^<>]{0,500})?>([^<>]{1,4000})<\/\1>/g,
    (m, navn, attr, vaerdi) => (skjul(navn, vaerdi) ? `<${navn}${attr || ''}>${NET_SKJULT}</${navn}>` : m));
  // <input name="csrf_token" value="…"> · <meta name="csrf-token" content="…"> · ogsaa uden anfoerselstegn (minificeret HTML)
  s = s.replace(/<(?:input|meta)\b[^<>]{0,2000}>/gi, (tag) => {
    const navn = /\bname\s*=\s*[\x22\x27]?([^\x22\x27\s>]{1,100})/i.exec(tag);
    return navn && netHemmeligtNavn(navn[1])
      ? tag.replace(/\b(value|content)(\s*=\s*)(?:([\x22\x27])[^\x22\x27]{0,4000}\3|[^\s\x22\x27<>]{1,4000})/i, (_m, a, lig, q) => `${a}${lig}${q || ''}${NET_SKJULT}${q || ''}`)
      : tag;
  });
  // navn: vaerdi (YAML, .properties) og [navn] => vaerdi (PHP's print_r) - kun hele linjer
  s = s.replace(/^([ \t]*)([A-Za-z_][\w.\-]{1,60})([ \t]*[:=][ \t]*)([^\s\x22\x27#<>{}\[\]][^\r\n]{0,2000})$/gm,
    (m, ind, navn, skille, vaerdi) => (skjul(navn, vaerdi.trim()) ? `${ind}${navn}${skille}${NET_SKJULT}` : m));
  s = s.replace(/^([ \t]*\[)([A-Za-z_][\w.\-]{1,60})(\][ \t]*=>[ \t]*)([^\r\n]{1,2000})$/gm,
    (m, ind, navn, skille, vaerdi) => (skjul(navn, vaerdi.trim()) ? `${ind}${navn}${skille}${NET_SKJULT}` : m));
  return netRensPar(netRensVaerdi(s));
}
// SVARETS krop. Kaldets egen krop optages ikke. status: svarets kode - 400 og op er et fejlsvar.
function netRensTekst(tekst, mime = '', status = null) {
  const fejl = typeof status === 'number' && status >= 400;
  let s = String(tekst == null ? '' : tekst);
  if (s.length > NET_LOFT.bodyRaaMaks) return { tekst: null, afkortet: 0, forStor: s.length };
  const m = String(mime || '').toLowerCase();
  let forrest = '';
  const xssi = /^\)\]\}\x27[^\n]{0,20}\n?/.exec(s);   // «)]}'» foran JSON (Angular, Google)
  if (xssi) { forrest = xssi[0]; s = s.slice(forrest.length); }
  const trimmet = s.trim();
  if (m.includes('json') || /^[\[{]/.test(trimmet)) {
    let laest = false;
    const lignerJson = (t) => /^[\[{]/.test(t) && /[\]}]$/.test(t);
    // Blev intet skjult, gives den oprindelige tekst: ellers mistede store tal cifre (1234567890123456789), og formatering
    // og dobbelte noegler forsvandt - ogsaa naar der intet var at skjule.
    const renJson = (t) => { const raa = JSON.parse(t); const ren = JSON.stringify(netRensJson(raa, 0, fejl ? 'status' : false)); return ren === JSON.stringify(raa) ? t : ren; };
    if (lignerJson(trimmet)) { try { s = renJson(trimmet); laest = true; } catch { /* maaske linjer af JSON */ } }
    if (!laest) {
      // Linjer af JSON - men kun hvis HVER linje ligner JSON: ellers kostede en krop paa 400.000 tegn 79.000 fejlede forsoeg (maalt).
      const linjer = trimmet.split(/\r?\n/);
      if (linjer.length > 1 && linjer.every((l) => !l.trim() || lignerJson(l.trim()))) {
        try { s = linjer.map((l) => (l.trim() ? renJson(l) : l)).join('\n'); laest = true; } catch { /* ikke NDJSON */ }
      }
    }
    if (!laest) s = netRensFritekst(s, fejl);
  } else if (m.includes('x-www-form-urlencoded') || /^[^\s<>{}=&]+=[^\s<>{}&]*(&[^\s<>{}=&]+=[^\s<>{}&]*)*$/.test(trimmet)) {
    s = netRensParametre(trimmet);
  } else {
    s = netRensFritekst(s, fejl);
  }
  s = forrest + s;
  return s.length > NET_LOFT.bodyTegn ? { tekst: s.slice(0, NET_LOFT.bodyTegn), afkortet: s.length - NET_LOFT.bodyTegn } : { tekst: s, afkortet: 0 };
}

// ── «Stop all agents» (1.35) ────────────────────────────────────────────────────────────────────────────────────────
// Popuppens knap saetter et maerke i chrome.storage.local. Saa laenge det staar, koerer INGEN kommando fra nogen agent:
// svaret er paused-by-user, og intet sendes til browseren. Maerket laeses fra lageret ved HVER kommando, saa det ogsaa holder
// efter en genstart af service workeren, og kun brugeren fjerner det (Resume i popuppen). En kommando, der allerede var i
// gang, da der blev trykket, koerer faerdig - den kan ikke kaldes tilbage.
const PAUSE_NOEGLE = 'bmcpPauset';
let pausetNu = false;   // kun til maerket paa ikonet; afgoerelsen laeser altid lageret
async function pauseTilstand() {
  try {
    const p = (await chrome.storage.local.get({ [PAUSE_NOEGLE]: null }))[PAUSE_NOEGLE];
    return p && typeof p.siden === 'number' ? p : null;
  } catch {
    // Review 30/11: kan maerket ikke laeses, vides det ikke, om brugeren har standset - saa koeres der ikke.
    return { ulaeselig: true };
  }
}
function pauseSvar(p) {
  if (p.ulaeselig) {
    return { ok: false, error: 'stop-state-unreadable', sent: false,
      note: 'The extension could not read whether the user has stopped all agents, so nothing was sent to the browser. ' +
        'Try again in a moment; if it keeps happening, ask the user to reload the extension on chrome://extensions.' };
  }
  return { ok: false, error: 'paused-by-user', sent: false, paused_since: new Date(p.siden).toISOString(),
    note: 'The user stopped all agents in the Browser MCP popup. Nothing was sent to the browser. Do not call again on your ' +
      'own and do not work around it: tell the user in the chat that Browser MCP is stopped, and carry on only after they ' +
      'click Resume in the popup.' };
}
function malPauseMaerke() {
  if (!pausetNu) return false;
  try {
    chrome.action.setBadgeText({ text: 'II' }); chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    chrome.action.setTitle({ title: 'Agent360 Browser MCP - all agents stopped by you' });
  } catch { /* intet ikon i proever */ }
  return true;
}
// Review 30/11: Stop standser ogsaa det, en agent har sat i gang paa forhaand - en armeret dialog-besvarelse (ellers blev
// brugerens EGET «Slet?» accepteret i agentens navn), en netvaerksoptagelse (ellers blev brugerens egne kald optaget) og et
// ventende spoergsmaal (ellers gik et svar, fx en kode, til agenten efter Stop).
function standsForhaandsarbejde() {
  for (const tabId of [...armeredeDialoger.keys()]) afvaebnDialog(tabId, 'the user stopped all agents');
  for (const [tabId] of [...netOptagelser]) { netAfbryd(tabId, 'the user stopped all agents'); netSluk(tabId); }   // og Network slukkes (#134 r4)
  emuRydAlle();   // #132: brugeren tager over - fanerne skal se ud, som de plejer
  hemmeligStop();   // 1.37: a waiting card for a secret ends (paused-by-user)
  for (const ask of [...pendingAsks.values()]) { try { ask.finish({ acknowledged: false, action: 'paused_by_user', values: {} }); } catch { /* allerede afsluttet */ } }
  // #133: en optagelse slutter; filen beholder det optagne (offscreen skubber resten og grunden, foer forbindelsen bruges til andet).
  if (optagelse) optagelseSlut('stopped-by-user');
  dlStands();   // 2.5c: a download that is coming in ends (stopped-by-user); the server throws the half file away
}
pauseTilstand().then((p) => { pausetNu = Boolean(p); malPauseMaerke(); });
chrome.storage.onChanged.addListener((aendringer, omraade) => {
  if (omraade !== 'local' || !(PAUSE_NOEGLE in aendringer)) return;
  const ny = aendringer[PAUSE_NOEGLE].newValue;
  pausetNu = Boolean(ny && typeof ny.siden === 'number');
  if (pausetNu) { standsForhaandsarbejde(); malPauseMaerke(); return; }
  // Resume: ikonet faar sit antal forbundne agenter tilbage (broen melder det kun, naar det aendrer sig).
  try {
    chrome.action.setTitle({ title: '' });
    chrome.action.setBadgeText({ text: '' });
    Promise.resolve(chrome.storage.local.get({ mcpCount: 0 })).then((r) => {
      const antal = Number(r && r.mcpCount) || 0;
      if (antal > 0 && !pausetNu) { chrome.action.setBadgeText({ text: String(antal) }); chrome.action.setBadgeBackgroundColor({ color: '#22c55e' }); }
      malHemmeligMaerke() || malOptagelsesMaerke();   // a card or a recording that began while the count was read keeps its mark
    }).catch(() => {});
  } catch { /* intet ikon i proever */ }
});

// ── #133 optagelse: optageren (start) ────────────────────────────────────────────────────────────────────────────────
// browser_recording: service workeren fanger billeder af SESSIONENS fane og giver dem til offscreen-dokumentet, der koder dem
// (H.264) og skubber fragmenterne til serveren paa den forbindelse, start kom fra. Designet: DESIGN-OPTAGELSE-133.md §7 og
// REVIEW-DESIGN-133-EFTER-MAALINGER-0212.md (B1, B3, B4, S8, S9, S10, S14).
//  - Fangsten gaar DIREKTE til chrome.debugger.sendCommand, aldrig gennem cdpSend (B3): cdpSend tilslutter debuggeren igen. Loesnes
//    debuggeren (brugerens Annullér, fanen lukkes), slutter optagelsen med debugger-detached og tilsluttes ikke igen.
//  - Hoejst ÉN fangst i gang i hele browseren, frigivet foerst naar Chrome har svaret - ikke ved tidsgraensen (B1, T6).
//  - Tempo: naeste fangst tidligst max(sidste start + 1/max_fps, sidste slut + OPT_K x sidste fangsttid). Efter en tidsgraense eller
//    fejl fordobles ventetiden op til 10 s. Fangsten sker i den faerdige stoerrelse (clip + scale), aldrig i fuld stoerrelse (M3).
//  - Én optagelse i browseren (v1). Fanen er sessionens aktive fane ved start; switch_tab flytter den ikke.
//  - Ingen billeder, mens ask_user venter paa den optagne fane (B4): videoen holder sidste billede, og tiden taelles.
//  - Et tik hvert sekund til offscreen, ogsaa uden billede (S10). Svarer offscreen, at den ikke kender optagelsen, stopper loekken.
const OPT_K = 3;                       // tempo-reglen (B1): fangsten optager hoejst ca. 25 % af tiden
// Tiderne i ét objekt (som NAV_FRISTER), saa proeverne kan korte dem ned uden at vente sekunder.
const OPT_FRISTER = {
  fangst: 10000,        // en fangst, der ikke har svaret efter dette, regnes som en tidsgraense (vinduet tegnes ikke)
  backoffStart: 500,    // foerste tidsgraense venter 1 s, saa 2, 4, 8 og hoejst 10 s
  backoffLoft: 10000,
  maal: 2000,           // sidens maal (Page.getLayoutMetrics) hentes hoejst hvert 2. sekund
  tik: 1000,
  slut: 10000,          // saa laenge ventes paa, at offscreen har skubbet resten
  tavs: 10000,          // review F5: saa laenge uden et svar fra offscreen, foer optagelsen slutter (samme vindue som offscreens S10)
  askFjern: 5000,       // review F2: saa laenge holdes pausen efter et spoergsmaal, mens prompten fjernes fra siden
  start: 15000,         // sidens maal ved start: CDP kan staa stille i sekunder under last (M3); hoejst det halve af serverens 30 s for start
};
const OPT_JPEG_KVALITET = 80;
const OPT_MAERKE = '● REC';       // maerket i fanegruppens navn, mens den optager (S8)
const OPT_GRUNDE_FRA_SERVER = new Set(['stop', 'disk-full', 'write-error', 'size-cap', 'invalid-data', 'disk-too-slow', 'start-failed',
  'start-refused', 'server-shutdown', 'ended']);
let optagelse = null;     // den ene optagelse i browseren (v1)
let optSlot = null;       // den ene CDP-kommando fra optageren i hele browseren; frigives foerst, naar Chrome har svaret
let optIFlugt = 0;        // til proeverne: kommandoer i luften nu, og det hoejeste nogensinde
let optIFlugtMaks = 0;

// Én kommando ad gangen. Svaret gives senest ved fristen; pladsen holdes, til Chrome har svaret (B1, T6). Fristen gaelder ogsaa
// ventetiden paa pladsen (review F4: en fangst, Chrome aldrig svarede paa, holdt ellers en ny start, til serverens 30 s var gaaet).
async function optKald(tabId, metode, p, fristMs = OPT_FRISTER.fangst) {
  const fristVed = Date.now() + fristMs;
  while (optSlot) {
    const rest = fristVed - Date.now();
    if (rest <= 0) {
      throw Object.assign(new Error(`${metode} was not sent: the previous capture had not answered within ${fristMs} ms`), { optFrist: true });
    }
    let ventUr;
    await Promise.race([optSlot, new Promise((ok) => { ventUr = setTimeout(ok, rest); })]);
    clearTimeout(ventUr);
  }
  const raa = Promise.resolve().then(() => chrome.debugger.sendCommand({ tabId }, metode, p));
  const afgjort = raa.then(() => {}, () => {});
  optSlot = afgjort;
  optIFlugt++;
  optIFlugtMaks = Math.max(optIFlugtMaks, optIFlugt);
  afgjort.then(() => { optIFlugt--; if (optSlot === afgjort) optSlot = null; });
  let ur;
  const frist = new Promise((_, afvis) => {
    ur = setTimeout(() => afvis(Object.assign(new Error(`${metode} did not answer within ${fristMs} ms`), { optFrist: true })),
      Math.max(1, fristVed - Date.now()));
  });
  try { return await Promise.race([raa, frist]); } finally { clearTimeout(ur); }
}

// Review F2: et spoergsmaal, der er afsluttet, men hvis prompt endnu ikke er fjernet fra siden (fane -> antal). Pausen holder, til den er
// vaek: ellers kunne naeste billede vise prompten med det, brugeren havde skrevet. Og en taeller pr. fane, der skifter, hver gang et
// spoergsmaal kommer frem eller afsluttes: en fangst, der var i luften imens, kasseres, ogsaa naar spoergsmaalet er slut, foer den svarer.
const optAskLukker = new Map();
const optAskSkift = new Map();
function optAskSkiftede(tabId) { optAskSkift.set(tabId, (optAskSkift.get(tabId) || 0) + 1); }
function optAskLukket(tabId, fjernet) {
  optAskLukker.set(tabId, (optAskLukker.get(tabId) || 0) + 1);
  optAskSkiftede(tabId);
  let ur;
  Promise.race([Promise.resolve(fjernet).catch(() => {}), new Promise((ok) => { ur = setTimeout(ok, OPT_FRISTER.askFjern); })]).then(() => {
    clearTimeout(ur);
    const n = (optAskLukker.get(tabId) || 1) - 1;
    if (n > 0) optAskLukker.set(tabId, n); else optAskLukker.delete(tabId);
    optAskSkiftede(tabId);
  });
}
// #133 (review F11, S6/T16): produktets eget skaermbillede, PDF og emulering paa den optagne fane deler optagerens ene plads, saa de
// aldrig er i luften samtidig med en fangst (B1: GPU-tiden), og optageren henter sidens maal igen efter en emulering. Pladsen holdes,
// til Chrome har svaret, som optagerens egne kald. Ventetiden har kaldets egen frist. Uden en optagelse paa fanen gaar kaldet direkte.
const OPT_DELT_PLADS = new Set(['Page.captureScreenshot', 'Page.printToPDF']);
async function medOptPlads(tabId, metode, fn, fristMs = OPT_FRISTER.fangst) {
  const r = optagelse;
  if (!r || r.slutter || r.tabId !== tabId) return fn();
  const fristVed = Date.now() + Math.max(1, fristMs);
  while (optSlot) {
    const rest = fristVed - Date.now();
    if (rest <= 0) throw new Error(`${metode} was not sent: the recording's capture of this tab had not answered within ${Math.round(fristMs / 100) / 10} s`);
    let ventUr;
    await Promise.race([optSlot, new Promise((ok) => { ventUr = setTimeout(ok, rest); })]);
    clearTimeout(ventUr);
  }
  let frigiv;
  const afgjort = new Promise((ok) => { frigiv = ok; });
  optSlot = afgjort;
  try {
    return await fn();
  } finally {
    if (optSlot === afgjort) optSlot = null;
    frigiv();
    if (String(metode).startsWith('Emulation.') && optagelse === r) r.maal = null;
  }
}

const optAskPaaFanen = (r) => [...pendingAsks.values()].some((a) => a && a.tabId === r.tabId) || optAskLukker.has(r.tabId);
const optDialogPaaFanen = (r) => Boolean(dialogFaner.get(r.tabId)?.boks);
const optLige = (n) => Math.max(16, Math.round(n / 2) * 2);

// Billedets kasse (S5): sidens stoerrelse i enhedspixel, passet ind i max_width x max_width med formen bevaret. Fast for hele optagelsen.
function optKasse(maal, maxBredde) {
  const css = maal?.cssVisualViewport;
  if (!css?.clientWidth || !css?.clientHeight) return null;
  const dpr = maal?.visualViewport?.clientWidth ? maal.visualViewport.clientWidth / css.clientWidth : 1;
  const w = css.clientWidth * dpr;
  const h = css.clientHeight * dpr;
  const f = Math.min(1, maxBredde / w, maxBredde / h);
  return { bredde: optLige(w * f), hoejde: optLige(h * f) };
}
// Fangstens clip: det synlige udsnit i CSS-pixel, skaleret saa billedet passer i kassen (M3: fang i den faerdige stoerrelse).
// Chrome tegner clip x scale x DPR enhedspixel (M3: 1440 x 0,4444 x 2 = 1280), saa skalaen er kassen delt med enhedspixlerne -
// ikke ganget med DPR igen (review F1: det gav 2560 px paa en Retina-skaerm i en kasse paa 1280).
function optClip(maal, kasse) {
  const css = maal?.cssVisualViewport;
  if (!css?.clientWidth || !css?.clientHeight) return null;
  const dpr = maal?.visualViewport?.clientWidth ? maal.visualViewport.clientWidth / css.clientWidth : 1;
  const skala = Math.min(1, kasse.bredde / (css.clientWidth * dpr), kasse.hoejde / (css.clientHeight * dpr));
  return { x: css.pageX || 0, y: css.pageY || 0, width: css.clientWidth, height: css.clientHeight, scale: Math.round(skala * 10000) / 10000 };
}

function optVenter(r, nu = Date.now()) {
  if (optAskPaaFanen(r)) return 'paused-for-user';
  if (optDialogPaaFanen(r)) return 'dialog';
  if (r.laastLogget) return 'locked-for-secret';   // 1.37 (round 4, F5): the loop skips pictures while the tab shows a locked document; `recording status` says so
  if (r.sidsteFejl && nu - (r.sidsteBillede || r.startet) > 2000) return 'covered';
  return null;
}
// Venter ask_user paa fanen? Pausen regnes fra spoergsmaalets start (ask.startet), ikke fra naar loekken opdager det: loekken kan
// sove i flere sekunder efter en langsom fangst. Kaldes af loekken, tikket og tallene.
function optPauseTjek(r, nu = Date.now()) {
  const asks = [...pendingAsks.values()].filter((a) => a && a.tabId === r.tabId);
  if (asks.length || optAskLukker.has(r.tabId)) {
    if (!r.pauseFra) r.pauseFra = Math.max(r.startet, Math.min(nu, ...asks.map((a) => (Number.isFinite(a.startet) ? a.startet : nu))));
    return true;
  }
  if (r.pauseFra) { r.pauseMs += Math.max(0, nu - r.pauseFra); r.pauseFra = 0; }
  return false;
}
function optStats(r, nu = Date.now()) {
  if (!r.slutter) optPauseTjek(r, nu);
  const sek = (ms) => Math.round(ms / 100) / 10;
  const gaaet = Math.max(1, nu - r.startet);
  return {
    tab_id: r.tabId, width: r.bredde, height: r.hoejde, frames: r.billeder, capture_timeouts: r.tidsgraenser, skipped_frames: r.oversprunget,
    paused_for_user_s: sek(r.pauseMs + (r.pauseFra ? nu - r.pauseFra : 0)),
    seconds_without_frames: sek(nu - (r.sidsteBillede || r.startet)),
    fps_reached: Math.round((r.billeder / (gaaet / 1000)) * 100) / 100,
    ...(r.foersteBillede ? { first_frame_after_s: sek(r.foersteBillede - r.startet) } : {}),
    waiting: optVenter(r, nu),
  };
}

// De billeder, max_fps ville have givet mellem denne fangst og den naeste, men som tempo-reglen (eller ventetiden efter en fejl)
// springer over. status melder dem som skipped_frames: paa en tung side kan optagelsen falde til ca. ét billede hvert 4-5 s (maalt 2/12).
function optTaelOversprungne(r, start) {
  const plads = 1000 / r.fps;
  r.oversprunget += Math.max(0, Math.floor((r.naeste - start) / plads + 1e-6) - 1);
}

// Sover, men vaagner, naar optagelsen slutter. Vaekkeren fjernes igen, naar turen er sovet (review F6: ellers voksede saettet hver tur).
function optSov(r, ms) {
  return new Promise((ok) => {
    const vaek = () => { clearTimeout(ur); r.vaekkere.delete(vaek); ok(); };
    const ur = setTimeout(() => { r.vaekkere.delete(vaek); ok(); }, Math.max(0, ms));
    r.vaekkere.add(vaek);
  });
}

async function optLoekke(r) {
  while (!r.slutter) {
    const vent = r.naeste - Date.now();
    if (vent > 0) { await optSov(r, vent); continue; }
    if (pausetNu) { await optSov(r, 250); continue; }   // «Stop all agents»: standsForhaandsarbejde afslutter optagelsen
    // B4: mens ask_user venter paa fanen, tages intet billede. Videoen holder sidste billede; tiden taelles.
    if (optPauseTjek(r)) { r.naeste = Date.now() + 250; continue; }
    // M6: med en aaben JavaScript-dialog haenger fangsten. Der ventes, til dialogen er lukket; optagelsen slutter ikke af den grund.
    if (optDialogPaaFanen(r)) { r.naeste = Date.now() + 500; continue; }
    // 1.37 (round 3, N4-rest): no picture of a document that is locked for a secret (browser_fill_secret).
    if (await optLaast(r)) { optLaastLog(r); r.naeste = Date.now() + 500; continue; }
    r.laastLogget = false;
    const start = Date.now();
    const askFoer = optAskSkift.get(r.tabId) || 0;
    const dokFoer = await optDokument(r);   // 1.37 (round 4, F3): the tab's top document before the picture
    let shot = null;
    try {
      if (!r.maal || start - r.maalTid > OPT_FRISTER.maal) {
        r.maal = await optKald(r.tabId, 'Page.getLayoutMetrics', {});
        r.maalTid = Date.now();
      }
      if (r.slutter) break;
      const clip = optClip(r.maal, r);
      if (!clip) throw new Error('the page reported no size');
      shot = await optKald(r.tabId, 'Page.captureScreenshot', { format: 'jpeg', quality: OPT_JPEG_KVALITET, clip });
    } catch (e) {
      if (e && e.optFrist) r.tidsgraenser++;
      r.sidsteFejl = String(e?.message || e).slice(0, 200);
      r.maal = null;   // maalene hentes igen efter en fejl (vinduet kan have skiftet stoerrelse)
      r.backoff = Math.min(OPT_FRISTER.backoffLoft, (r.backoff || OPT_FRISTER.backoffStart) * 2);
      r.naeste = Math.max(start + 1000 / r.fps, Date.now() + r.backoff);
      optTaelOversprungne(r, start);
      continue;
    }
    const slut = Date.now();
    r.backoff = 0;
    r.sidsteFejl = null;
    r.naeste = Math.max(start + 1000 / r.fps, slut + OPT_K * (slut - start));
    optTaelOversprungne(r, start);
    // Et billede, der blev taget, mens et spoergsmaal kom frem paa fanen, kan vise det (B4): det kasseres. Det samme efter slut og Stop.
    if (r.slutter || pausetNu || optPauseTjek(r) || (optAskSkift.get(r.tabId) || 0) !== askFoer || typeof shot?.data !== 'string' || !shot.data) continue;
    // 1.37 (round 3, N4-rest): the locked document may have come back while the picture was taken: it is thrown away like the ones above.
    if (await optLaast(r)) { optLaastLog(r); continue; }
    // 1.37 (round 4, F3): the two looks are snapshots. The locked document may have come and gone again while the picture was taken, so the picture is
    // also thrown away when the tab shows another document than before it (only a tab that has lock entries is looked at: nothing else costs a step).
    if ((await optDokument(r)) !== dokFoer) continue;
    let svar = null;
    try { svar = await chrome.runtime.sendMessage({ type: 'bmcp_rec_frame', id: r.id, data: shot.data }); } catch { svar = null; }
    if (svar && svar.kendt === false) { optagelseSlut(svar.grund || 'ended', { fraOffscreen: true, r }); break; }
    if (!optOffscreenSvarede(r, svar)) continue;
    // Review F9: et billede, offscreen smider (koeen er fuld, billedet kan ikke laeses), taeller offscreen som dropped_frames - ikke her.
    if (svar && svar.ok && !svar.dropped) {
      r.billeder++;
      r.sidsteBillede = Date.now();
      if (!r.foersteBillede) r.foersteBillede = r.sidsteBillede;
    }
  }
}

// 1.37 (round 3, N4-rest): browser_fill_secret refuses to start while a recording runs on the tab, and `recording start` is refused on a locked
// document - but a recording that was started on ANOTHER document runs on when the locked one comes back from the back/forward cache, and would
// film what the person typed. The loop looks at the lock before and after every picture: while the tab shows a locked document (or the stored lock
// cannot be read, which counts as locked) no picture is taken, the video holds its last picture, and ONE line goes to the worker's console - ids and
// no values - for the episode.
async function optLaast(r) {
  if (!hemmeligTilstandLaest) await hemmeligLaesLager();
  return await hemmeligLaast(r.tabId);
}
// The id of the tab's top document when the tab has lock entries (HEMMELIG_UKENDT when Chrome does not say), else null (laasDokumentId, below).
async function optDokument(r) {
  return await laasDokumentId(r.tabId);
}
function optLaastLog(r) {
  if (r.laastLogget) return;
  r.laastLogget = true;
  console.log(`[MCP] recording ${r.id}: pictures of tab ${r.tabId} are skipped while it shows a document locked for a secret (browser_fill_secret); the video holds its last picture`);
}

// Review F5: er offscreen-dokumentet vaek (det gik ned, eller Chrome lukkede det), fejler hver besked. Tre fejl i traek (billede eller
// tik), eller 10 s uden et svar, afslutter optagelsen - ellers blev siden ved med at blive fanget, og REC stod, uden at noget blev skrevet.
const OPT_SEND_FEJL = 3;
function optOffscreenSvarede(r, svar) {
  if (svar && typeof svar === 'object') { r.sendFejl = 0; r.sidsteSvar = Date.now(); return true; }
  r.sendFejl = (r.sendFejl || 0) + 1;
  if (r.sendFejl >= OPT_SEND_FEJL || Date.now() - (r.sidsteSvar || r.startet) > OPT_FRISTER.tavs) optagelseSlut('ended', { r });
  return false;
}

async function optTik(r) {
  if (r.slutter) return;
  const stats = optStats(r);
  let svar = null;
  try { svar = await chrome.runtime.sendMessage({ type: 'bmcp_rec_tick', id: r.id, stats }); } catch { svar = null; }
  if (r.slutter) return;
  if (svar && svar.kendt === false) { optagelseSlut(svar.grund || 'ended', { fraOffscreen: true, r }); return; }
  optOffscreenSvarede(r, svar);
}

// ── Synligheden (S8): gruppens navn, en notifikation, ikonets maerke og en raekke i popuppen ──
// ÉN funktion bygger gruppens navn; alle steder, der saetter det, bruger den (ny gruppe, set_group_label, optagelsens start og slut).
function gruppeTitel(session) {
  const optager = optagelse && !optagelse.slutter && optagelse.session === session;
  return optager ? `${session.label} ${OPT_MAERKE}` : session.label;
}
function optOpdaterGruppe(session) {
  if (!session || session.groupId === null || session.groupId === undefined) return;
  Promise.resolve().then(() => chrome.tabGroups.update(session.groupId, { title: gruppeTitel(session) })).catch(() => {});
}
// REC paa ikonet, mens der optages - medmindre «Stop all agents» (II) eller et spoergsmaal (!) har forrang.
function malOptagelsesMaerke() {
  if (!optagelse || optagelse.slutter || !optagelse.koerer || pausetNu || pendingAsks.size > 0) return false;
  try {
    chrome.action.setBadgeText({ text: 'REC' }); chrome.action.setBadgeBackgroundColor({ color: '#dc2626' });
    chrome.action.setTitle({ title: 'Agent360 Browser MCP - an agent is recording a tab (Stop all agents ends it)' });
  } catch { /* intet ikon i proever */ }
  return true;
}
function malMaerkeEfterOptagelse() {
  if (pendingAsks.size > 0) return;   // spoergsmaalets ! staar; det rydder selv op
  try {
    chrome.action.setTitle({ title: '' });
    const antal = [...sessions].filter(([k, s]) => Number(k) > 0 && s.beholdt !== true).length;
    chrome.action.setBadgeText({ text: antal > 0 ? String(antal) : '' });
    chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
  } catch { /* intet ikon i proever */ }
  malPauseMaerke() || malHemmeligMaerke();   // a card for a secret that waits keeps its KEY when a recording ends
}
function optSynligStart(r, tab) {
  optOpdaterGruppe(r.session);
  malHemmeligMaerke() || malOptagelsesMaerke();
  Promise.resolve(chrome.notifications.create(`bmcp-rec-${r.id}`, {
    type: 'basic', iconUrl: 'icons/icon-128.png', title: `${r.session.label} is recording a tab`,
    message: `Browser MCP is recording "${String(tab.title || tab.url || 'a tab').slice(0, 80)}" to a video file on this computer. ` +
      'It ends when the agent stops it, or when you click Stop all agents in the Browser MCP popup.',
    priority: 0, silent: true,
  })).catch(() => {});
  Promise.resolve(chrome.storage.session.set({ bmcpOptagelse: { label: r.session.label, tab_id: r.tabId,
    url: String(tab.url || '').slice(0, 200), since: r.startet } })).catch(() => {});
}
function optSynligSlut(r) {
  optOpdaterGruppe(r.session);
  malMaerkeEfterOptagelse();
  Promise.resolve(chrome.notifications.clear(`bmcp-rec-${r.id}`)).catch(() => {});
  Promise.resolve(chrome.storage.session.set({ bmcpOptagelse: null })).catch(() => {});
}

// Afslutter optagelsen (foerste grund vinder). Offscreen faar grunden og skubber resten, foer svaret kommer - medmindre det var
// offscreen selv, der sluttede (fraOffscreen). Pladsen i browseren frigives, naar offscreen har svaret (eller efter 10 s).
function optagelseSlut(grund, { fraOffscreen = false, r = optagelse } = {}) {
  if (!r) return Promise.resolve(null);
  if (r.slutter) return r.slutLoefte;
  r.slutter = true;
  r.grund = grund;
  clearInterval(r.tik);
  clearTimeout(r.varighedsUr);
  try { chrome.debugger.onEvent.removeListener(optSidenFaldt); } catch { /* ingen lytter */ }
  for (const v of r.vaekkere) { try { v(); } catch { /* sovet faerdig */ } }
  r.vaekkere.clear();
  if (r.pauseFra) { r.pauseMs += Date.now() - r.pauseFra; r.pauseFra = 0; }
  r.slutLoefte = (async () => {
    let svar = null;
    if (!fraOffscreen && r.koerer) {
      let ur;
      try {
        svar = await Promise.race([
          chrome.runtime.sendMessage({ type: 'bmcp_rec_end', id: r.id, reason: grund, stats: optStats(r) }),
          new Promise((ok) => { ur = setTimeout(() => ok(null), OPT_FRISTER.slut); }),
        ]);
      } catch { svar = null; } finally { clearTimeout(ur); }
    }
    if (optagelse === r) optagelse = null;
    if (r.koerer) optSynligSlut(r);
    // S9: en ventende opdatering ventede paa optagelsen.
    if (opdateringVenter && kommandoerIGang === 0) planlaegOpdatering(OPDATERING_STILLE_MS);
    return svar;
  })();
  return r.slutLoefte;
}

// Slutvejene, der ikke er et kald: fanen lukkes, debuggeren loesnes, siden gaar ned, sessionen frigives, «Stop all agents».
function optFaneLukket(tabId) { if (optagelse && optagelse.tabId === tabId) optagelseSlut('tab-closed'); }
function optFrakoblet(tabId, grund = 'debugger-detached') { if (optagelse && optagelse.tabId === tabId) optagelseSlut(grund); }
function optRydSession(session) { if (optagelse && optagelse.session === session) optagelseSlut('session-released'); }
function optSidenFaldt(kilde, metode) {
  if (metode === 'Inspector.targetCrashed' && optagelse && kilde && kilde.tabId === optagelse.tabId) optagelseSlut('tab-crashed');
}
// En genstartet service worker har ingen optagelse i hukommelsen: popuppens raekke ryddes (offscreen afslutter selv efter 10 s uden tik).
Promise.resolve().then(() => chrome.storage.session.set({ bmcpOptagelse: null })).catch(() => {});
// Review F12: ogsaa «● REC» i gruppernes navne og optagelsens notifikation - ellers sagde de «optager», til sessionen sluttede.
Promise.resolve().then(() => chrome.tabGroups.query({})).then((grupper) => {
  for (const g of Array.isArray(grupper) ? grupper : []) {
    if (typeof g?.title === 'string' && g.title.endsWith(` ${OPT_MAERKE}`)) {
      Promise.resolve(chrome.tabGroups.update(g.id, { title: g.title.slice(0, -(OPT_MAERKE.length + 1)) })).catch(() => {});
    }
  }
}).catch(() => {});
Promise.resolve().then(() => chrome.notifications.getAll()).then((alle) => {
  for (const id of Object.keys(alle || {})) if (id.startsWith('bmcp-rec-')) Promise.resolve(chrome.notifications.clear(id)).catch(() => {});
}).catch(() => {});

const OPT_IKKE_OPTAGBAR = /^(about|chrome|chrome-extension|chrome-search|chrome-untrusted|devtools|edge|view-source):/i;

async function optagelseStart(port, params) {
  const id = typeof params.id === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(params.id) ? params.id : null;
  if (!id) return { ok: false, error: 'invalid-argument', sent: false, note: 'The recording has no valid id. Nothing was recorded.' };
  if (optagelse) {
    return { ok: false, error: 'recording-running', sent: false,
      note: `A recording is already running in this browser (${optagelse.session?.label || 'another session'}). One recording at a time: ` +
        'stop it first. Nothing was recorded.' };
  }
  const tal = (v, standard, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : standard);
  const session = getSession(port);
  // Pladsen tages med det samme (foer foerste await), saa to samtidige start aldrig begge faar den (T11).
  const r = { id, port, session, gen: session.gen ?? null, tabId: null, fps: tal(params.max_fps, 2, 0.1, 2),
    maxBredde: Math.round(tal(params.max_width, 1280, 160, 1280)), varighedS: Math.round(tal(params.max_duration_s, 600, 1, 3600)),
    bredde: 0, hoejde: 0, startet: Date.now(), naeste: 0, backoff: 0, maal: null, maalTid: 0, billeder: 0, tidsgraenser: 0, oversprunget: 0,
    sidsteBillede: 0, foersteBillede: 0, sidsteFejl: null, pauseMs: 0, pauseFra: 0, vaekkere: new Set(), slutter: false,
    koerer: false, grund: null, tik: null, varighedsUr: null, slutLoefte: null };
  optagelse = r;
  const afvis = (svar) => { if (optagelse === r) optagelse = null; return { sent: false, ...svar }; };
  // S14: kun sessionens aktive fane, og der oprettes ingen fane (getSessionTab ville lave en tom about:blank).
  const tabId = session.activeTabId;
  const tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab) {
    return afvis({ ok: false, error: 'no-active-tab', note: 'This session has no active tab to record. Open the page with ' +
      'browser_navigate (or pick a tab with browser_switch_tab) first. Nothing was recorded, and no tab was opened.' });
  }
  const adresse = String(tab.url || tab.pendingUrl || '');
  if (!adresse || OPT_IKKE_OPTAGBAR.test(adresse)) {
    const art = adresse ? adresse.split(':')[0] : 'an empty';
    return afvis({ ok: false, error: 'page-not-recordable', tab_id: tab.id,
      note: `Cannot record ${art}: pages — navigate to a real page first. Nothing was recorded.` });
  }
  r.tabId = tab.id;
  try {
    await debuggerAttach(tab.id);
    const maal = await optKald(tab.id, 'Page.getLayoutMetrics', {}, OPT_FRISTER.start);
    const kasse = optKasse(maal, r.maxBredde);
    if (!kasse) throw new Error('the page reported no size');
    r.bredde = kasse.bredde; r.hoejde = kasse.hoejde; r.maal = maal; r.maalTid = Date.now();
  } catch (e) {
    return afvis({ ok: false, error: 'recording-failed', tab_id: tab.id,
      note: `The extension could not start recording the tab (${String(e?.message || e).slice(0, 200)}). Nothing was recorded.` });
  }
  if (r.slutter) return afvis({ ok: false, error: 'recording-failed', tab_id: tab.id, note: `The recording ended before it started (${r.grund}).` });
  // Offscreen-dokumentet koder og skubber paa den forbindelse, start kom fra (port + generation). Det tjekker selv, at den er bevist.
  let klar = null;
  try {
    klar = await chrome.runtime.sendMessage({ type: 'bmcp_rec_start', id, port, gen: r.gen, width: r.bredde, height: r.hoejde, fps: r.fps });
  } catch (e) { klar = { ok: false, error: 'recording-failed', note: `The extension's bridge did not answer (${String(e?.message || e).slice(0, 160)}).` }; }
  if (!klar || klar.ok !== true) {
    return afvis({ ok: false, error: typeof klar?.error === 'string' ? klar.error : 'recording-failed', tab_id: tab.id,
      note: typeof klar?.note === 'string' ? klar.note : 'The extension could not start the video encoder. Nothing was recorded.' });
  }
  if (r.slutter) return afvis({ ok: false, error: 'recording-failed', tab_id: tab.id, note: `The recording ended before it started (${r.grund}).` });
  // Inspector.targetCrashed kommer kun med domaenet slaaet til (fanen gaar ned: tab-crashed). Ingen fare, hvis det fejler.
  optKald(tab.id, 'Inspector.enable', {}, 5000).catch(() => {});
  // Lytteren findes kun, mens der optages (ellers ville hver haendelse fra hver fane gaa gennem den).
  if (!chrome.debugger.onEvent.hasListener(optSidenFaldt)) chrome.debugger.onEvent.addListener(optSidenFaldt);
  r.koerer = true;
  r.startet = Date.now();
  r.tik = setInterval(() => { optTik(r).catch(() => {}); }, OPT_FRISTER.tik);
  r.varighedsUr = setTimeout(() => optagelseSlut('max-duration', { r }), r.varighedS * 1000);
  optSynligStart(r, tab);
  optLoekke(r).catch((e) => { console.warn('[MCP] recording loop:', e?.message || e); optagelseSlut('ended', { r }); });
  return { ok: true, recording: true, id, tab_id: tab.id, width: r.bredde, height: r.hoejde };
}

async function optagelseStop(params) {
  const r = optagelse;
  if (!r || (typeof params.id === 'string' && params.id !== r.id)) {
    return { ok: false, error: 'not-recording', sent: false, note: 'No recording with this id is running in the extension.' };
  }
  const grund = typeof params.reason === 'string' && OPT_GRUNDE_FRA_SERVER.has(params.reason) ? params.reason : 'stop';
  await optagelseSlut(grund, { r });
  return { ok: true, recording: false, id: r.id, reason: r.grund, ...optStats(r) };
}
// ── #133 optagelse: optageren (slut) ─────────────────────────────────────────────────────────────────────────────────

// tabId -> { aktiv, ejer (sessionens objekt), startet, brugt, naeste, poster: [], vedRid: Map, droppet, afbrudt, afbrudtVed }
// Posterne rummer KUN rensede adresser og headere. Ingen kroppe.
const netOptagelser = new Map();
function netAktiv(tabId) { const o = netOptagelser.get(tabId); return Boolean(o && o.aktiv); }
// I brug: aktiv, eller ved at starte (pladsen er taget, Chrome har ikke svaret endnu) - saa slukker ingen Network under den.
function netIBrug(tabId) { const o = netOptagelser.get(tabId); return Boolean(o && (o.aktiv || !o.afbrudt)); }
// Network-domaenet slukkes, naar ingen bruger det: ellers bliver Chrome ved med at sende brugerens senere trafik til
// service workeren og gemme svarenes kroppe. tabId -> antal wait_for_network i gang (de taender og slukker selv).
const netVenter = new Map();
function netSluk(tabId) {
  if (netIBrug(tabId) || netVenter.has(tabId)) return;
  // Direkte til Chrome, uden om cdpSend: den ville koble debuggeren til igen, og er den vaek, er Network allerede slukket.
  try { Promise.resolve(chrome.debugger.sendCommand({ tabId }, 'Network.disable', {})).catch(() => {}); } catch { /* intet at slukke */ }
}
// Optagelsen lever af debugger-forbindelsen. Mister fanen den - ogsaa naar vi selv kobler fra (reattach_debugger, en
// frigivet session) - er optagelsen afbrudt: det sete bliver staaende, og naeste laesning siger det.
function netAfbryd(tabId, grund) {
  const o = netOptagelser.get(tabId);
  if (o && o.aktiv) { o.aktiv = false; o.afbrudt = grund; o.afbrudtVed = Date.now(); }
}
// En session, hvis forbindelse er slut, optager ikke videre: ellers blev brugerens egne klik i fanen optaget, efter at
// agenten var vaek, og den naeste, der fik fanen, kunne laese dem.
function netRydSession(session) {
  for (const [tabId, o] of [...netOptagelser]) if (o.ejer === session) { netOptagelser.delete(tabId); netSluk(tabId); }
}
// En optagelse, ingen har laest i 10 minutter, standser sig selv, og en standset optagelse smides vaek 10 minutter senere.
// Det lukker de veje, hvor en forbindelse ender, uden at nogen siger det (en erstattet bro, en parkeret session).
// Network slukkes med netSluk, som lader det vaere, mens et wait_for_network paa samme fane er i gang.
function netRydGamle(nu = Date.now()) {
  for (const [tabId, o] of [...netOptagelser]) {
    if (o.aktiv && nu - o.brugt > NET_LOFT.tomgangMs) { netAfbryd(tabId, 'it was not read for 10 minutes'); netSluk(tabId); }
    else if (!o.aktiv && nu - (o.afbrudtVed || 0) > NET_LOFT.tomgangMs) netOptagelser.delete(tabId);
  }
}

function netLytter(source, method, p) {
  const o = source && source.tabId != null ? netOptagelser.get(source.tabId) : null;
  if (!o || !o.aktiv || !p || typeof method !== 'string' || !method.startsWith('Network.')) return;
  const nu = Date.now();
  if (nu - o.brugt > NET_LOFT.tomgangMs) { netAfbryd(source.tabId, 'it was not read for 10 minutes'); netSluk(source.tabId); return; }
  if (method === 'Network.requestWillBeSent') {
    const foer = o.vedRid.get(String(p.requestId).slice(0, 100));
    if (foer && p.redirectResponse) {   // en omdirigering: samme requestId, nyt kald
      foer.status = p.redirectResponse.status ?? null;
      foer.resHeaders = netRensHeaders(p.redirectResponse.headers);
      foer.omdirigeretTil = netRensUrl(p.request?.url || '');
      foer.faerdig = true;
      foer.ms = nu - foer.startMs;
    }
    const url = netRensUrl(p.request?.url || '');
    const post = { id: o.naeste++, rid: netKopi(String(p.requestId).slice(0, 100)), session: source.sessionId || null, url, urlSoeg: url.toLowerCase(), method: netKopi(String(p.request?.method || 'GET').slice(0, 20)),
      type: p.type ? netKopi(String(p.type).slice(0, 30)) : null, startMs: nu, status: null, mime: null, size: null, ms: null, fejl: null, afbrudtKald: false, faerdig: false,
      reqHeaders: netRensHeaders(p.request?.headers), resHeaders: null, harKrop: typeof p.request?.postData === 'string' || p.request?.hasPostData === true,
      fraCache: false, omdirigeretTil: null };
    o.poster.push(post);
    o.vedRid.set(post.rid, post);
    while (o.poster.length > NET_LOFT.poster) {
      const ud = o.poster.shift();
      if (o.vedRid.get(ud.rid) === ud) o.vedRid.delete(ud.rid);
      o.droppet++;
    }
    return;
  }
  const post = o.vedRid.get(String(p.requestId).slice(0, 100));
  if (!post) return;
  if (method === 'Network.responseReceived') {
    post.status = p.response?.status ?? null;
    post.mime = p.response?.mimeType ? netKopi(String(p.response.mimeType).slice(0, 100)) : null;
    post.resHeaders = netRensHeaders(p.response?.headers);
    post.fraCache = p.response?.fromDiskCache === true || p.response?.fromPrefetchCache === true;
    if (!post.type && p.type) post.type = netKopi(String(p.type).slice(0, 30));
  } else if (method === 'Network.loadingFinished') {
    post.size = typeof p.encodedDataLength === 'number' ? p.encodedDataLength : null;
    post.faerdig = true;
    post.ms = nu - post.startMs;
  } else if (method === 'Network.loadingFailed') {
    post.fejl = netKopi(String(p.errorText || 'failed').slice(0, 200));
    post.afbrudtKald = p.canceled === true;
    post.faerdig = true;
    post.ms = nu - post.startMs;
  }
}
// Lytteren saettes foerst paa, naar den foerste optagelse starter: uden en optagelse koster vaerktoejet intet, og
// dialog-vagtens «praecis én lytter» (udvidelse-klik) gaelder stadig.
let netLytterPaa = false;

// status-filtret: 404 · "404" · ">=400" · "<300" · "4xx" · "failed" (kaldet fik aldrig et svar)
function netStatusPasser(post, filter) {
  if (filter == null || filter === '') return true;
  const f = String(filter).trim().toLowerCase();
  if (f === 'failed') return Boolean(post.fejl);
  const s = post.status;
  let m = /^([1-5])xx$/.exec(f);
  if (m) return typeof s === 'number' && Math.floor(s / 100) === Number(m[1]);
  m = /^(>=|<=|>|<|=)?\s*(\d{3})$/.exec(f);
  if (!m) return null;   // ukendt filter - kalderen svarer invalid-filter
  if (typeof s !== 'number') return false;
  const n = Number(m[2]);
  return m[1] === '>=' ? s >= n : m[1] === '<=' ? s <= n : m[1] === '>' ? s > n : m[1] === '<' ? s < n : s === n;
}
function netUdPost(post, medHeaders) {
  const ud = { id: post.id, method: post.method, url: post.url, type: post.type ? String(post.type).toLowerCase() : null,
    status: post.status, mime: post.mime, size: post.size, ms: post.ms, finished: post.faerdig };
  if (post.fejl) { ud.failed = post.fejl; if (post.afbrudtKald) ud.canceled = true; }
  if (post.fraCache) ud.from_cache = true;
  if (post.omdirigeretTil) ud.redirected_to = post.omdirigeretTil;
  if (post.harKrop) ud.has_request_body = true;
  if (medHeaders) { ud.request_headers = post.reqHeaders || {}; ud.response_headers = post.resHeaders || {}; }
  return ud;
}
const NET_NOTE_RENSET = 'Redacted before it left the extension: Authorization, Cookie, Set-Cookie and other secret-looking headers; ' +
  'token-like parameters and keys, also inside Location and Referer; a value given for a secret-named field ({"field":"password","value":...}); and values shaped ' +
  'like a JWT, a Bearer token or a well-known API key (shown as REDACTED). Request bodies are not captured. The rules go by name ' +
  'and shape, so a secret under another name is not caught: read a body before you paste it anywhere public. When something in ' +
  'a JSON body is redacted, the body is written out again, so its formatting, duplicate keys and very large numbers can differ from what was sent.';
const NET_NOTE_DAEKNING = 'Requests made by frames from another site and by workers may not be captured.';

// Sessionens optagelse til read og stop: den paa tab_id, ellers den paa den aktive fane, ellers sessionens eneste.
function netFind(ejer, aktivTabId, tabId) {
  const egne = [...netOptagelser].filter(([, o]) => o.ejer === ejer);
  if (tabId != null) return { fundet: egne.find(([id]) => id === Number(tabId)) || null, egne };
  return { fundet: egne.find(([id]) => id === aktivTabId) || (egne.length === 1 ? egne[0] : null), egne };
}

async function netStart(tabId, ejer) {
  netRydGamle();
  const foer = netOptagelser.get(tabId);
  if (foer && foer.aktiv && foer.ejer === ejer) {
    foer.brugt = Date.now();
    return { ok: true, capturing: true, already_capturing: true, tab_id: tabId, requests: foer.poster.length, last_id: foer.naeste - 1,
      note: 'This tab was already being captured; the buffer was kept. Call action "stop" first for an empty one.' };
  }
  const andre = [...netOptagelser].filter(([id]) => id !== tabId);
  const egne = andre.filter(([, x]) => x.ejer === ejer).map(([id]) => id);
  if (egne.length >= NET_LOFT.prSession || andre.length >= NET_LOFT.iAlt) {
    return { ok: false, error: 'too-many-captures', capturing_tabs: egne,
      note: `A chat can capture at most ${NET_LOFT.prSession} tabs at a time (${NET_LOFT.iAlt} in the whole browser). ` +
        (egne.length ? `Stop one first: action "stop" with tab_id ${egne.join(' or ')}.` : 'Other chats hold them all right now; try again later.') };
  }
  if (!netLytterPaa) { chrome.debugger.onEvent.addListener(netLytter); netLytterPaa = true; }
  // Pladsen tages, FOER vi venter paa Chrome: to samtidige start maa ikke begge komme under loftet.
  const nu = Date.now();
  const o = { aktiv: false, ejer, startet: nu, brugt: nu, naeste: 1, poster: [], vedRid: new Map(), droppet: 0, afbrudt: null, afbrudtVed: nu };
  netOptagelser.set(tabId, o);
  try {
    await debuggerAttach(tabId);
    await cdpSend(tabId, 'Network.enable', {});
  } catch (e) {
    if (netOptagelser.get(tabId) === o) netOptagelser.delete(tabId);
    throw e;
  }
  if (netOptagelser.get(tabId) !== o) { netSluk(tabId); return { ok: false, error: 'not-capturing', tab_id: tabId, note: 'The capture was stopped while it was starting. Call action "start" again.' }; }
  // «Stop all agents» trykket, mens vi ventede paa Chrome: optagelsen maa ikke begynde - den ville optage brugerens egne klik
  // under pausen, og agenten kunne laese dem bagefter. (Network slukkes ogsaa her.)
  if (pausetNu) {
    netOptagelser.delete(tabId);
    netSluk(tabId);
    return { ok: false, error: 'paused-by-user', capturing: false, tab_id: tabId,
      note: 'The user stopped all agents in the Browser MCP popup while the capture was starting, so nothing is being captured. ' +
        'Do not call again on your own: tell the user in the chat that Browser MCP is stopped, and carry on only after they resume it.' };
  }
  o.aktiv = true;
  o.brugt = Date.now();
  return { ok: true, capturing: true, tab_id: tabId, max_requests: NET_LOFT.poster,
    note: 'Capturing this tab\'s requests from now on (what was sent before is not seen). Do the action, then call action "read" - ' +
      'with since_id to see only what came after an earlier read. The capture follows the tab across page loads and ends with ' +
      'action "stop", when the tab closes, when the debugger is detached, when this chat\'s connection ends, when the extension ' +
      'restarts, or when it has not been read for 10 minutes. ' + NET_NOTE_DAEKNING + ' ' + NET_NOTE_RENSET };
}

async function netLaes(tabId, params = {}, ejer = undefined) {
  netRydGamle();
  const o = netOptagelser.get(tabId);
  if (!o || (ejer !== undefined && o.ejer !== ejer)) {
    const egne = [...netOptagelser].filter(([, x]) => ejer !== undefined && x.ejer === ejer).map(([id]) => id);
    return { ok: false, error: 'not-capturing', tab_id: tabId,
      note: 'Nothing is being captured on this tab. Call action "start" before the action whose requests you want to see' +
        ' (a capture also ends when the extension restarts, or when it has not been read for 10 minutes).' +
        (egne.length ? ` Your captures are on tab ${egne.join(' and ')}: pass tab_id to read one.` : '') };
  }
  o.brugt = Date.now();
  const medHeaders = params.include_headers === true;
  const loft = medHeaders ? NET_LOFT.laesMedHeadere : NET_LOFT.laes;
  const maksLaes = Math.max(1, Math.min(loft, Number(params.limit) > 0 ? Math.floor(Number(params.limit)) : Math.min(loft, NET_LOFT.laesStandard)));
  const urlDel = typeof params.url_contains === 'string' ? params.url_contains.slice(0, 500).toLowerCase() : null;
  const metode = typeof params.method === 'string' ? params.method.toUpperCase() : null;
  const type = typeof params.resource_type === 'string' ? params.resource_type.toLowerCase() : null;
  const siden = Number(params.since_id) > 0 ? Number(params.since_id) : 0;
  if (params.status != null && params.status !== '' && netStatusPasser({ status: 200 }, params.status) === null) {
    return { ok: false, error: 'invalid-filter', filter: 'status', value: String(params.status).slice(0, 40),
      note: 'status takes a code (404), a comparison (">=400", "<300"), a class ("4xx") or "failed" (the request never got a response).' };
  }
  // Filtret ser den RENSEDE adresse: en soegning kan ikke bruges til at gaette en skjult vaerdi.
  const passer = o.poster.filter((p) => p.id > siden
    && (!urlDel || p.urlSoeg.includes(urlDel))
    && (!metode || p.method.toUpperCase() === metode)
    && (!type || String(p.type || '').toLowerCase() === type)
    && netStatusPasser(p, params.status) === true);
  const valgt = passer.slice(-maksLaes);
  const svar = { ok: true, capturing: o.aktiv, tab_id: tabId, requests: valgt.map((p) => netUdPost(p, medHeaders)),
    matched: passer.length, last_id: o.naeste - 1 };
  if (passer.length > valgt.length) svar.not_shown = passer.length - valgt.length;
  if (o.droppet) svar.dropped_oldest = o.droppet;
  if (o.afbrudt) svar.interrupted = o.afbrudt;
  const noter = [];
  if (svar.not_shown) noter.push(`${svar.not_shown} older matching requests are not shown: narrow the filters, or read them with a lower since_id and a limit` +
    (medHeaders ? ` (with include_headers at most ${NET_LOFT.laesMedHeadere} per read).` : '.'));
  if (o.droppet) noter.push(`The buffer holds the newest ${NET_LOFT.poster} requests; ${o.droppet} older ones were dropped.`);
  if (o.afbrudt) noter.push(`The capture stopped (${o.afbrudt}); what was seen until then is still here. Call action "start" to capture again.`);

  // Svarets krop, kun for de kald agenten peger paa - renset, FOER den afkortes.
  const oensket = params.include_body == null ? [] : [].concat(params.include_body).slice(0, 50).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (oensket.length) {
    svar.bodies = [];
    for (const id of oensket.slice(0, NET_LOFT.bodyIds)) {
      const p = o.poster.find((x) => x.id === id);
      if (!p) { svar.bodies.push({ id, body: null, body_note: 'No request with this id in the buffer.' }); continue; }
      const b = { id, status: p.status, mime: p.mime };
      if (!p.faerdig || p.fejl) { b.body = null; b.body_note = p.fejl ? `The request failed (${p.fejl}); there is no body.` : 'The request has not finished yet; read again in a moment.'; svar.bodies.push(b); continue; }
      if (!o.aktiv) { b.body = null; b.body_note = 'The capture has stopped, so Chrome no longer has this body.'; svar.bodies.push(b); continue; }
      let ur;
      const hentet = await Promise.race([
        cdpSend(tabId, 'Network.getResponseBody', { requestId: p.rid }, p.session).then((r) => ({ r }), (e) => ({ e })),
        new Promise((ok) => { ur = setTimeout(() => ok({ e: new Error('Chrome did not answer in time') }), NET_LOFT.bodyVentMs); }),
      ]).finally(() => clearTimeout(ur));
      if (hentet.e || !hentet.r) {
        b.body = null;
        b.body_note = 'Chrome no longer has this body (' + String(hentet.e?.message || 'no answer').slice(0, 120) + '). Bodies are gone after the page navigates; read them before that.';
      } else if (hentet.r.base64Encoded) {
        b.body = null;
        b.body_note = `Binary content (${String(hentet.r.body || '').length} base64 characters), not shown.`;
      } else {
        const r = netRensTekst(hentet.r.body, p.mime || '', p.status);
        if (r.forStor) { b.body = null; b.body_note = `The body is ${r.forStor} characters, more than this tool reads (${NET_LOFT.bodyRaaMaks}); it is not shown.`; }
        else { b.body = r.tekst; if (r.afkortet) { b.body_cut = r.afkortet; b.body_note = `The body was cut: ${r.afkortet} more characters are not shown.`; } }
      }
      svar.bodies.push(b);
    }
    if (oensket.length > NET_LOFT.bodyIds) noter.push(`include_body takes at most ${NET_LOFT.bodyIds} ids per call; the rest were skipped.`);
  }
  noter.push(NET_NOTE_RENSET);
  svar.note = noter.join(' ');
  return svar;
}

async function netStop(tabId, ejer = undefined) {
  const o = netOptagelser.get(tabId);
  if (!o || (ejer !== undefined && o.ejer !== ejer)) return { ok: true, capturing: false, tab_id: tabId, was_capturing: false, note: 'Nothing was being captured on this tab.' };
  netOptagelser.delete(tabId);
  netSluk(tabId);   // ogsaa efter en optagelse, der var standset af tomgang: Network stod stadig taendt
  return { ok: true, capturing: false, tab_id: tabId, was_capturing: o.aktiv, requests_seen: o.naeste - 1,
    note: 'The capture ended and its buffer was discarded.' };
}


// ── CDP-fristen er et SIGNAL, ikke en saetning ──────────────────────────────
// FUNDET 19/9 af Astra, efterproevet: fire steder afgjorde de, at en handling var
// UVIS - og dermed om svaret baerer `maaske_landet` - ved at regex-matche den danske
// tekst «svarede ikke inden» i fejlens besked. Astra oversatte teksten i hukommelsen
// og koerte samme press_key-forloeb: `maaske_landet` forsvandt, og advarslen mod blind
// gentagelse med den. Altsaa kunne en ren tekstrettelse - eller en oversaettelse -
// tavst slaa praecis den aerlighed fra som 1.29.2 handlede om.
//
// Det er husets egen lære, skrevet ned 7/9: et ord kan ikke baere en regel. Fejlen
// baerer nu et flag. Teksten maa aendres, oversaettes og omskrives frit; signalet
// foelger ikke med. Tekst-matchet bevares som bagstopper for fejl der er rejst
// andre steder fra.
function cdpFristFejl(besked) {
  const e = new Error(besked);
  e.cdpFrist = true;
  return e;
}
function erCdpFrist(e) {
  if (e && e.cdpFrist === true) return true;
  return /did not respond within|svarede ikke inden/.test((e && e.message) || '');
}

// sessionId (1.31.0): en frame fra et andet domaene (OOPIF) er sit eget maal i debuggeren. Den naas gennem fanens egen
// tilslutning med flade sessioner (Target.setAutoAttach, flatten:true, Chrome 125+), ved at sende sessionId med.
function cdpMedFrist(tabId, method, params, sessionId = null, fristMs = null) {
  let ur;
  const frist = fristMs != null ? fristMs : cdpFrist(method, params);
  const send = () => chrome.debugger.sendCommand(sessionId ? { tabId, sessionId } : { tabId }, method, params);
  return Promise.race([
    OPT_DELT_PLADS.has(method) && !sessionId ? medOptPlads(tabId, method, send, frist) : send(),   // #133 (review F11)
    new Promise((_, afvis) => {
      // MAALT 11/9 (raa CDP-proeve i Chrome for Testing): Chrome leverer ikke Input.* til en fane i baggrunden.
      // Kaldet haenger, og efter aktivering svarer det paa millisekunder. Fejlen siger det, saa agenten ved hvad den goer.
      const hint = String(method).startsWith('Input.')
        // #69 (MAALT 13/10): et klik paa et link, der aabnede «Leave site?», endte her ogsaa - og svaret pegede kun paa en baggrundsfane.
        ? ' (the tab is probably in the background - Chrome does not deliver mouse or keyboard input to a tab that is not active; call browser_switch_tab and try again. ' +
          'Or the input opened a dialog - an alert, a confirm or "Leave site?" - which blocks the tab until it is answered; see browser_handle_dialog)'
        : '';
      ur = setTimeout(() => afvis(cdpFristFejl(`CDP did not respond within ${frist} ms: ${method}${hint}`)), frist);
    }),
  ]).finally(() => clearTimeout(ur));
}

// Fejl FOER noget er sendt til Chrome (kaldets tid er brugt): kalderen ved, at intet er koert.
function ikkeSendtFejl(besked) {
  const e = new Error(besked);
  e.ikkeSendt = true;
  return e;
}

// slut (R133, Astra): kaldets sluttid. Fristen regnes EFTER tilslutningen herunder, ved hvert forsoeg, og er tiden brugt,
// sendes intet - ellers kunne en langsom tilslutning skubbe afsendelsen forbi serverens frist.
async function cdpSend(tabId, method, params = {}, sessionId = null, slut = null, vagt = null) {
  await debuggerAttach(tabId);
  let lastMsg = '';
  // 4 total attempts (initial + 3 retries) for read-only methods; backoff 100/300/500ms.
  // Handles aggressive auto-detach on anti-automation sites (Apple ASC, Salesforce, etc.)
  // where Chrome re-detaches between attach and command execution.
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      let frist = null;
      if (slut != null) {
        frist = Math.min(cdpFrist(method, params), slut - Date.now());
        if (frist <= 0) throw ikkeSendtFejl(`the call ran out of time before ${method} could be sent`);
      }
      // Den sidste afsendelseskontrol (R134): har kaldets ydre frist allerede svaret, sendes agentkoden ikke.
      if (vagt) {
        if (vagt.lukket) throw ikkeSendtFejl('the call had already answered that its time ran out; the code was not sent');
        vagt.sendt = true;
      }
      return await cdpMedFrist(tabId, method, params, sessionId, frist);
    } catch (e) {
      const msg = e?.message || String(e);
      const isDetachError =
        msg.includes('not attached') ||
        msg.includes('Detached') ||
        msg.includes('detached') ||
        msg.includes('Debugger is gone') ||
        msg.includes('No tab with given id');
      if (!isDetachError) throw e;
      lastMsg = msg;
      debuggerAttached.delete(tabId);
      if (!RETRYABLE_CDP_METHODS.has(method)) {
        // Side-effectful methods (Input.*) — re-attach for next caller but signal
        // to handler so it can fall back to chrome.scripting (e.g., synthetic click).
        try { await debuggerAttach(tabId); } catch {}
        throw new Error(`Debugger detached during ${method} — not auto-retried (side-effect risk). Original: ${msg}`);
      }
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, 100 + attempt * 200));
        try { await debuggerAttach(tabId); } catch (attachErr) {
          throw new Error(`Re-attach failed during ${method}: ${attachErr.message}`);
        }
      }
    }
  }
  throw new Error(`Debugger detached repeatedly during ${method} (4 attempts). Last: ${lastMsg}`);
}

// Clean up debugger + session refs when tabs close
// Faner agenten selv lukkede via close_tab. En tom session betyder kun "arbejdet er slut"
// hvis det var BRUGEREN der lukkede den sidste fane.
const agentLukkedeFaner = new Set();
// R173: close_tab-handleren koerer lukningerne én ad gangen gennem denne kaede.
let fanelukninger = Promise.resolve();
const fanerUnderLukning = new Set();   // R174: fjernelsen er sendt, Chrome har ikke svaret endnu
// R175 (Opus): serverens partitionslukning giver hver close_tab 5 s - udvidelsens frist skal ligge inden for, ellers giver
// serveren op foerst og ser aldrig tab-not-closed.
const LUK_FANE = { ms: 4000, svarMs: 800 };
// Porte hvor VI selv har bedt serveren slippe porten, fordi sessionen var tom.
// Skelnen betyder alt i releaseSession: en frivillig frigivelse maa aldrig lukke
// faner, mens en uventet afbrydelse (chatten er vaek) netop skal rydde op.
// 1.32 (S4): port -> den generation (forbindelse), frigivelsen blev bestilt for (null for en session uden generation).
const frivilligtFrigivet = new Map();
// R138 (Astra, MAALT i model): et kald fra en forbindelse, der er lukket, ventede i sessionsgendannelsen, mens en ny forbindelse
// tog porten; bagefter koerte det sin kode i den nye forbindelses fane og stemplede sessionen tilbage. Broen sender
// session_disconnect med forbindelsens generation, naar den lukker; de generationer huskes her pr. port (de seneste 16), og et kald
// fra en af dem koerer intet. Kun i hukommelsen: en genstartet service worker har ingen ventende kald fra foer genstarten.
const lukkedeGen = new Map();   // port -> Set af generationer, hvis forbindelse er lukket
// R141 (Astra, MAALT i model): et lagersvar kan vaere AELDRE end en ws_status, udvidelsen allerede har faaet. Broens seneste portliste
// holdes derfor ogsaa i hukommelsen, sat synkront i lytteren. null = ingen status siden service workeren startede.
let broensPorte = null;
function forbindelsenLukket(port, gen) {
  if (typeof gen !== 'string') return;
  const saet = lukkedeGen.get(port) || new Set();
  saet.add(gen);
  while (saet.size > 16) saet.delete(saet.values().next().value);
  lukkedeGen.set(port, saet);
}
// R138 (Opus, LAEST): erstatter udvidelsen selv broen (closeDocument), faar det gamle dokuments forbindelser ingen
// session_disconnect. En generation er `<dokument>-<nr>` (offscreen.js), og der findes kun ét offscreen-dokument ad gangen: kommer
// en kommando fra et NYT dokument, eller genopbygges broen, er alle det gamle dokuments forbindelser lukkede.
let broensDokument = null;
const doedeDokumenter = new Set();   // hoejst 16
function dokumentAf(gen) {
  const i = typeof gen === 'string' ? gen.lastIndexOf('-') : -1;
  return i > 0 ? gen.slice(0, i) : null;
}
function dokumentDoedt(dok) {
  if (!dok) return;
  doedeDokumenter.add(dok);
  while (doedeDokumenter.size > 16) doedeDokumenter.delete(doedeDokumenter.values().next().value);
}
function kommandoFraDokument(gen) {
  const dok = dokumentAf(gen);
  if (!dok || doedeDokumenter.has(dok)) return;
  if (broensDokument && broensDokument !== dok) dokumentDoedt(broensDokument);
  broensDokument = dok;
}
function broenErstattes() { dokumentDoedt(broensDokument); broensDokument = null; }
// R141 (Opus H3): kastede closeDocument, er broen kun vaek, hvis Chrome siger, at dokumentet ikke findes. Kan det ikke afgoeres: ikke vaek.
// R143 (Opus, MAALT med injektion): et enkelt falsk hasDocument-svar markerede en levende bro doed. Broen er kun vaek, naar Chromes
// kontekstliste OGSAA er tom - to uafhaengige kilder. Findes getContexts ikke (Chrome foer 116), gaelder hasDocument alene.
async function broenErVaek() {
  if (await chrome.offscreen.hasDocument().catch(() => true)) return false;
  if (typeof chrome.runtime.getContexts !== 'function') return true;
  const kontekster = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }).catch(() => null);
  return Array.isArray(kontekster) && kontekster.length === 0;
}
const fraLukketForbindelse = (port, gen) => typeof gen === 'string'
  && (!!lukkedeGen.get(port)?.has(gen) || doedeDokumenter.has(dokumentAf(gen)));
const LUKKET_SVAR = { ok: false, error: 'connection-closed', sent: false,
  note: 'This call came from a connection to the extension that has closed since; nothing was run.' };
// Hvilken plads en chat sidst havde, husket paa dens pid — ikke paa porten.
//
// MAALT 8/9 (#17): siden porten slippes naar en session er faerdig, slettes sessionen.
// Kommer chatten tilbage, faar den det laveste LEDIGE nummer — saa en chat der var
// "Claude 3" vender tilbage som "Claude 1" i en anden farve, og brugeren kan ikke
// genkende sin egen fanegruppe. Identiteten hoerer til chatten, ikke til porten.
//
// Garantien er praecis "dit gamle nummer HVIS det er ledigt". Er det taget, vinder den
// nulevende session — ellers ville vi genindfoere den navnekollision som lavest-ledige-
// nummer blev indfoert for at loese.
const pladsPrPid = new Map();
function husketPlads(pid, nummer) {
  if (typeof pid !== 'number') return;
  pladsPrPid.set(pid, nummer);
  // Kortet maa ikke vokse i det uendelige paa en langtlevende worker.
  if (pladsPrPid.size > 60) pladsPrPid.delete(pladsPrPid.keys().next().value);
}

// ── Armerede dialog-haandterere, pr. fane ──────────────────────────────────────
// MAALT 22/8 af flowtesten: handle_dialog var ubrugelig som den var skrevet. Den
// BLOKEREDE i op til 10 sekunder mens den ventede paa en dialog — men en alert(),
// confirm() eller prompt() dukker foerst op naar man klikker paa noget, og klikket
// kan ikke ske mens kaldet blokerer. Man kunne altsaa hverken arme den foerst eller
// kalde den bagefter: naar dialogen foerst staar der, er hele fanen laast, og
// klik-vaerktoejet naar ikke frem. Vaerktoejet kunne kun lykkes hvis en ANDEN aabnede
// dialogen paa praecis det rigtige tidspunkt.
//
// Nu armerer den og vender tilbage med det samme. Lytteren bliver siddende og tager
// den naeste dialog paa fanen. `wait: true` giver den gamle blokerende adfaerd for
// de tilfaelde hvor dialogen allerede er undervejs.
const armeredeDialoger = new Map();
// R174 (Astra, MAALT): armeringen fulgte kun fanen i det oejeblik, dialogen kom - et skift vaek og tilbage slap igennem. Et
// skift af sessionens aktive fane afvaebner nu straks den gamle fanes armering. Samme skift glemmer en OAuth-tilbagevenden
// (R173), medmindre det er popuppen selv, der bliver aktiv. ALLE skift af sessionens aktive fane til en fane gaar herigennem.
function skiftAktiv(session, id) {
  const gammel = session.activeTabId;
  if (gammel != null && gammel !== id && armeredeDialoger.has(gammel)) {
    afvaebnDialog(gammel, 'the session moved to another tab before a dialog appeared, so the arming was dropped');
  }
  if (session.tilbageTil && id !== session.tilbageTil.popup) session.tilbageTil = null;
  if (id !== gammel) session.skiftNr = (session.skiftNr || 0) + 1;   // R175: et kald kan se, om der blev skiftet undervejs
  session.activeTabId = id;
}
// R173 (Opus, MAALT i egen session): mellemrummet mellem to af en agents kald var 20-108 s - 10 s brod forloebet «armer, klik».
// Beskyttelsen ligger i typefiltret, afvaebningen ved side- og faneskift og loftet; standarden er derfor loftet.
const DIALOG_ARMERING = { standard: 30000, loft: 30000 };
// Loeftet for den senest armerede dialog pr. fane. Ligger UDEN for armeredeDialoger,
// fordi lytteren afvaebner i samme oejeblik dialogen aabner — og klikket skal kunne
// vente paa svaret BAGEFTER.
const dialogLoefter = new Map();   // tabId -> Promise   // tabId → { timer, action, accept, text, udloeb, opfyld }

function afvaebnDialog(tabId, grund) {
  const a = armeredeDialoger.get(tabId);
  if (!a) return;
  clearTimeout(a.timer);
  armeredeDialoger.delete(tabId);
  // MAALT 22/8: her stoppede funktionen. Loeftet blev ALDRIG opfyldt, saa en kalder
  // med `wait: true` haengte for evigt ad to helt almindelige veje — fanen blev
  // lukket, eller et andet handle_dialog armerede paa samme fane. Ingen fejl, intet
  // svar, bare stilhed. Nu faar kalderen altid et svar.
  if (grund && a.opfyld) a.opfyld({ ok: false, error: grund });
}

// ── #69 (1.30.3): én dialog-koordinator for hele udvidelsen ──────────────────────
// Design: ~/.claude/plans/browsermcp-1302-2026-10-07/DESIGN-1.30.3-og-1.31-SAMLET.md (godkendt af Astra og Opus, R107).
// Foer 1.30.3 havde handle_dialog sin egen lytter, og navigate ingen: et navigate paa en side med «Leave site?» svarede
// ok:true med den GAMLE adresse (tabs.update loeser foer boksen kommer, maalt F1), og boksen blev staaende.
//
// Nu er der én lytter (dialogKoordinator), og den er det ENESTE sted, der sender Page.handleJavaScriptDialog
// (kildeproeven i test/dialog-1303.test.mjs). Hvem der svarer, vaelges ÉN gang, naar boksen aabner, i samme synkrone tur
// som armeringens udloebstjek: en gyldig armering (handle_dialog) forbruges, ellers svarer det navigate, der ejer fanen og
// HAR sendt sin adresse (Stay, eller Leave med leave_page:true), ellers ingen. Dommen kommer KUN fra
// Page.javascriptDialogClosed - aldrig fra svaret paa kommandoen (det var mutant M2's moenster, og mains handle_dialog).
// Tilstand pr. fane: ejer (et navigate i gang), boks (en set, aaben boks), pendingUrl (en navigation, der kan
// fuldfoere senere), uafgjort (et tabs.update, Chrome endnu ikke har svaret paa, efter at loftet ramte) og udestaaende
// (vores egne Page.handleJavaScriptDialog-kald, Chrome endnu ikke har svaret paa - CDP har intet dialog-id, saa et
// forsinket svar rammer den boks, der staar der, naar det lander; R108 Astra 2).
const NAV_FRISTER = { port: 8000, luk: 5000, loft: 25000 };
const dialogFaner = new Map();   // tabId -> { ejer, boks, pendingUrl, uafgjort, udestaaende, lukketFane }
let naesteNavOp = 0;
function dialogFane(tabId) {
  let s = dialogFaner.get(tabId);
  if (!s) {
    s = { ejer: null, boks: null, pendingUrl: null, uafgjort: null, udestaaende: new Set(), lukketFane: false };
    dialogFaner.set(tabId, s);
  }
  return s;
}

// Det ENESTE sted, der sender Page.handleJavaScriptDialog. Svaret paa kommandoen er ikke dommen - Closed er.
function dialogSvar(tabId, boks, accept, promptText, af) {
  boks.besvaretAf = af;
  boks.accept = accept;
  boks.svaretVed = Date.now();
  // Kaldet holdes som udestaaende, til Chrome har svaret: indtil da kan det lande paa en ANDEN boks paa fanen (R108).
  const s = dialogFane(tabId);
  const svarId = {};
  s.udestaaende.add(svarId);
  let kald;
  try { kald = Promise.resolve(chrome.debugger.sendCommand({ tabId }, 'Page.handleJavaScriptDialog', { accept, promptText: promptText || '' })); }
  catch (e) { kald = Promise.reject(e); }
  kald.catch((e) => { boks.svarFejl = e?.message || String(e); })
    .finally(() => { s.udestaaende.delete(svarId); if (s.ejer && s.ejer.vaek) s.ejer.vaek(); });
}

function vaekDialogVentere(s, boks) {
  if (boks && boks.vedLukket) boks.vedLukket(boks);
  if (s && s.ejer && s.ejer.vaek) s.ejer.vaek();
}

function dialogKoordinator(source, method, p) {
  // D24d: the one standing debugger.onEvent listener also carries the Basic auth events (no listener of their own).
  if (method === 'Fetch.authRequired') { try { hemmeligBasicAuth(source, p); } catch { /* nothing about the challenge is logged */ } return; }
  if (method === 'Network.responseReceived' || method === 'Fetch.requestPaused') basicHaendelse(source, method, p);
  const tabId = source && source.tabId;
  if (tabId == null) return;
  if (method === 'Page.javascriptDialogOpening') {
    const s = dialogFane(tabId);
    const boks = { type: String(p?.type || ''), message: String(p?.message ?? ''), url: p?.url ?? null,
      besvaretAf: null, ejer: s.ejer, armering: null, lukket: null };
    s.boks = boks;
    // R108 (Opus): boksen registreres ogsaa paa ejeren, saa en boks, der aabner OG lukker, mens navigate venter paa et
    // opslag, ikke gaar tabt.
    // R109 (Astra 3): kun bokse, der aabner EFTER adressen er sendt - et Stay fra sidens egen navigation foer det er ikke vores.
    if (s.ejer && s.ejer.sent) s.ejer.bokse.push(boks);
    const a = armeredeDialoger.get(tabId);
    const udloebet = !!a && a.udloeb != null && Date.now() >= a.udloeb;
    // 1.33 (privat rapport 4.2): en armeret accept svarede ogsaa «Leave site?» - en glemt armering kunne forlade en side med
    // ugemt arbejde. Accept af beforeunload kraever nu leave_page: true ved armeringen; ellers bliver armeringen staaende til
    // naeste alert/confirm/prompt, og boksen gaar til navigates eget svar (Stay) eller bliver staaende til brugeren.
    // En armeret dismiss (Stay) kan ikke miste noget og svarer som foer.
    // #90 (1.36, arasmileska): en armering uden action accepterede ogsaa en confirm («Delete this item?») og svarede en prompt.
    // Nu svarer en armering uden action kun en alert (den har kun OK); en confirm eller prompt bliver staaende, til agenten
    // vaelger. Review 10/12 (Opus S3): armeringen afvaebnes samtidig - én armering, ét svar (se else-grenen nedenfor).
    const udenValg = !!a && a.udenAction === true && (boks.type === 'confirm' || boks.type === 'prompt');
    const forbeholdt = !!a && ((boks.type === 'beforeunload' && a.action === 'accept' && a.leave !== true) || udenValg);
    // R173 (Astra, MAALT): efter switch_tab til en anden fane svarede armeringen stadig den gamle fanes naeste confirm. En
    // armering gaelder kun, mens fanen er sin sessions aktive fane - ogsaa naar skiftet skete, mens armeringen blev sat.
    let ejer = null;
    for (const [, sess] of sessions) if (sess.tabIds.has(tabId)) { ejer = sess; break; }
    const flyttet = !!a && !!ejer && ejer.activeTabId !== tabId;
    const gyldig = !!a && !udloebet && !forbeholdt && !flyttet && !pausetNu;   // Stop: intet besvares i agentens navn
    if (gyldig) {
      afvaebnDialog(tabId);   // forbruges - uden grund, for vi svarer selv lige her
      boks.armering = a;
      dialogSvar(tabId, boks, a.action !== 'dismiss', a.text, 'handle_dialog');
      boks.armUr = setTimeout(() => {
        if (!boks.lukket && a.opfyld) a.opfyld(dialogUbekraeftet(boks));
      }, NAV_FRISTER.luk);
    } else {
      if (udloebet) afvaebnDialog(tabId, 'the arming expired before a dialog appeared');
      else if (flyttet) afvaebnDialog(tabId, 'the session moved to another tab before a dialog appeared, so the arming was dropped');
      // #90: den, der venter paa armeringen (wait: true, eller klikket), faar besked nu - ellers ventede den hele levetiden og
      // fik «No dialog appeared». Review 10/12 (Opus S3): armeringen afvaebnes samtidig - én armering, ét svar. Blev den
      // staaende, accepterede den i stilhed den alert, der kom efter agentens svar paa confirm'en («Could not delete …»), og
      // ingen fik alertens tekst. Nu bliver den alert staaende, og agentens naeste kald melder den med teksten (som i 1.35).
      else if (udenValg && !pausetNu) { if (a.opfyld) a.opfyld(handlingKraevet(boks, true)); afvaebnDialog(tabId); }
      if (s.ejer && s.ejer.sent && boks.type === 'beforeunload') dialogSvar(tabId, boks, s.ejer.leave === true, '', 'navigate');
    }
    // R10: behold en ny ubesvaret boks til slutvurdering, ogsaa naar den siden besvares eller bortfald rydder s.boks.
    if (!boks.armering && !boks.besvaretAf) s.senesteUbesvaredeBoks = boks;
    vaekDialogVentere(s, null);
  } else if (method === 'Page.frameNavigated') {
    // R173 (Astra, MAALT): efter et dokumentskift i fanen svarede armeringen den nye sides confirm (og med leave_page dens
    // «Leave site?»). Samtykket gjaldt den side, agenten saa - et nyt dokument i hovedrammen afvaebner.
    if (p && p.frame && !p.frame.parentId) {
      const s = dialogFane(tabId);
      s.dokGen = (s.dokGen || 0) + 1;
      noterNav(tabId, { nytDokument: true });
      if (armeredeDialoger.has(tabId)) afvaebnDialog(tabId, 'the page changed (a new document loaded) before a dialog appeared, so the arming was dropped');
    }
  } else if (method === 'Page.frameRequestedNavigation') {
    if (p && (!p.disposition || p.disposition === 'currentTab')) noterNav(tabId, { frameId: p.frameId, grund: p.reason });
  } else if (method === 'Page.javascriptDialogClosed') {
    const s = dialogFaner.get(tabId);
    const boks = s && s.boks;
    if (!boks) return;
    s.boks = null;
    // Kun «Leave site?» afgoer en ventende navigation (Stay annullerer, Leave lader den fortsaette); en alert goer ikke.
    if (boks.type === 'beforeunload') s.pendingUrl = null;
    boks.lukket = { result: p?.result === true };
    clearTimeout(boks.armUr);
    if (boks.armering && boks.armering.opfyld) {
      boks.armering.opfyld({ ok: true, dialog_type: boks.type, message: boks.message,
        action: boks.lukket.result ? 'accept' : 'dismiss', answered_by: 'handle_dialog' });
    }
    vaekDialogVentere(s, boks);
  }
}
chrome.debugger.onEvent.addListener(dialogKoordinator);

// R174 (Astra, MAALT): en URL-sammenligning baerer ikke dokumentbindingen - samme adresse genindlaest, eller en ny adresse
// efter det sidste opslag, slap igennem. Hver fane har en dokumentgeneration, som taelles op, naar Chrome begynder at indlaese
// et dokument i den. En armering gaelder kun i den generation, den blev sat i, og den afvaebnes straks. Fejler reglen, er det
// i den sikre retning (en armering droppes, en dialog besvares ikke) - aldrig et svar paa en side, agenten ikke saa.
// R175 (Opus, MAALT i Chrome 155): «loading» kommer ogsaa ved pushState, replaceState, hash og en iframe, der skifter adresse -
// ikke kun ved et nyt dokument. Det afvaebnede en armering, saa en confirm efter et SPA-skift stod ubesvaret og klikket hang.
// «loading» bruges derfor til at se, om noget skiftede, mens et handle_dialog-kald koerer (den sikre retning: page-changed),
// og til at spoerge, om hovedrammen har faaet et nyt dokument (loaderTjek nedenfor).
// En sat armering afvaebnes af hovedrammens Page.frameNavigated (et nyt dokument, ogsaa en genindlaesning; aldrig et SPA-skift
// eller en iframe). Opus maalte: «loading» kommer aldrig foer «Leave site?» (0/9), og frameNavigated kommer foer en ny sides
// straks-confirm (12/12).
// R176 (Opus, MAALT i Chrome 155): en prerender-aktivering (speculation rules) skifter dokument UDEN frameNavigated - kun
// «loading» og en ny loaderId i hovedrammen. Armeringen svarede den nye sides confirm (9/9). En armering baerer derfor
// hovedrammens loaderId, og ved «loading» spoerges Chrome: er det et andet dokument, afvaebnes den. Kan det ikke afgoeres
// (intet svar, intet id), afvaebnes den ogsaa - den sikre retning.
// Kendt rest (R177-R178, begge konsulenter): aabner den nye sides dialog inden for ca. 10 ms efter en prerender-aktivering, foer
// Chromes svar kommer, besvares den stadig. Svaret kan ikke ventes paa - mens en dialog staar aaben, svarer Page.getFrameTree ikke
// (MAALT i Chrome 155, intet svar paa 3 s), og at vente ville faa en SPA-confirm til at haenge (R175). At binde armeringen til
// sidens ramme-id'er lukkede kapløbet, men en iframe fra et andet site (en anden proces) staar ikke i getFrameTree, saa dens
// dialoger blev ikke besvaret (Opus R178, MAALT i Chrome: en regression mod 1.32) - den binding er derfor ikke med.
const hovedRamme = async (tabId) => {
  const t = await venteMedFrist(cdpSend(tabId, 'Page.getFrameTree', {}), NAV_FRISTER.port).catch(() => null);
  return (t && t !== FRIST_UDLOEB && t.frameTree && t.frameTree.frame) || null;
};
const hovedLoader = async (tabId) => (await hovedRamme(tabId))?.loaderId || null;
// Navigations seen in a tab, numbered, so a click can ask what happened since it pressed.
function noterNav(tabId, n) {
  const s = dialogFane(tabId);
  s.navNr = (s.navNr || 0) + 1;
  s.navLog = [...(s.navLog || []).slice(-19), { nr: s.navNr, ...n }];
}
const navNr = (tabId) => dialogFaner.get(tabId)?.navNr || 0;
const navSiden = (tabId, nr) => (dialogFaner.get(tabId)?.navLog || []).filter((n) => n.nr > nr);
async function loaderTjek(tabId, a) {
  const nu = a.loader ? await hovedLoader(tabId) : null;
  if (armeredeDialoger.get(tabId) !== a) return;   // forbrugt eller afloest imens
  if (!nu || nu !== a.loader) afvaebnDialog(tabId, 'the page changed (a new document became active) before a dialog appeared, so the arming was dropped');
}
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info || info.status !== 'loading') return;
  const s = dialogFane(tabId);
  s.dokGen = (s.dokGen || 0) + 1;
  const a = armeredeDialoger.get(tabId);
  if (a) loaderTjek(tabId, a);
});

// Debuggeren faldt af, eller fanen lukkede: en boks, vi kendte, er nu ukendt. Intet sendes igen; Page.enable-porten
// afgoer naeste kald (en aaben boks faar den til at haenge, maalt F4).
function dialogFaneMistet(tabId, fanenLukket) {
  const s = dialogFaner.get(tabId);
  if (!s) return;
  const boks = s.boks;
  s.boks = null;
  // Svar, der var undervejs, kan ikke lande laengere (debuggeren er vaek); porten afgoer naeste kald.
  s.udestaaende.clear();
  if (fanenLukket) { s.lukketFane = true; dialogFaner.delete(tabId); }
  if (boks) {
    boks.mistet = fanenLukket ? 'tab-closed' : 'debugger-detached';
    clearTimeout(boks.armUr);
    if (boks.armering && boks.armering.opfyld) {
      boks.armering.opfyld(fanenLukket ? { ok: false, error: 'tab-closed', note: 'The tab was closed while its dialog was open.' }
        : dialogUbekraeftet(boks));
    }
  }
  vaekDialogVentere(s, boks);
}

function dialogFelter(boks) {
  return { dialog_type: boks.type, message: boks.message };
}

// #159 (fund 2, MAALT af en ekstern tester paa 1.35.0): en side bag en aaben JavaScript-boks svarer ikke et script, saa
// browser_execute_script ventede hele sit budget (30 s) og switch_tab til en fane, hvis lukning holdt en «Leave site?», ventede paa
// sit synlighedsspoergsmaal, til serveren gav op. Koordinatoren kender boksen fra Page.javascriptDialogOpening - navigate, pdf og
// emulate svarer allerede derfra - og de to vaerktoejer gor det nu ogsaa. Raadet er det samme som navigate's dialog-open.
const DIALOG_AABEN_RAAD = 'Answer it with browser_handle_dialog (action "accept" or "dismiss"; for "Leave site?", dialog_type ' +
  'beforeunload, the page may hold unsaved work: dismiss it first (staying loses nothing), then ask the user with browser_ask_user, ' +
  'and only if they agree do the action again and accept with leave_page: true).';

// #90 (1.36): svaret, naar en confirm eller prompt staar aaben, og agenten ikke valgte action. Intet er sendt; boksen staar.
function handlingKraevet(boks, armeret = false) {
  return { ok: false, error: 'action-required', ...dialogFelter(boks), sent: false,
    note: `A ${boks.type} is open on this tab, and ${armeret ? 'the arming' : 'this call'} gave no action, so it was not ` +
      'answered and stays open. Call browser_handle_dialog again with action "accept" or "dismiss". When the choice ' +
      'matters (for example "Delete this item?"), ask the user first (browser_ask_user).' };
}

const FRIST_UDLOEB = Symbol('frist');
function venteMedFrist(loefte, ms) {
  let ur;
  return Promise.race([loefte, new Promise((r) => { ur = setTimeout(() => r(FRIST_UDLOEB), Math.max(0, ms)); })])
    .finally(() => clearTimeout(ur));
}

// handle_dialog paa en set, aaben boks: svar nu gennem koordinatoren og vent paa Chromes Closed (5 s).
async function besvarAabenBoks(tabId, boks, action, promptText, forlad = false, valgt = true) {
  const sf = dialogFaner.get(tabId);
  if (!boks.besvaretAf && sf && sf.udestaaende.size) {
    return { ok: false, error: 'dialog-being-answered', ...dialogFelter(boks), answered_by: 'an earlier answer',
      note: 'An earlier answer to a dialog on this tab has not been confirmed by Chrome yet, and it would land on this ' +
        'dialog. Wait a moment, then look at the tab before you act again.' };
  }
  // Et svar uden Closed efter fristen er ikke «under besvarelse» laengere - det er ubekraeftet, og intet sendes igen.
  if (boks.besvaretAf && Date.now() - boks.svaretVed >= NAV_FRISTER.luk) return dialogUbekraeftet(boks);
  if (boks.besvaretAf) {
    return { ok: false, error: 'dialog-being-answered', ...dialogFelter(boks), answered_by: boks.besvaretAf,
      note: boks.besvaretAf === 'navigate'
        ? 'browser_navigate is answering this dialog (Stay, or Leave with leave_page:true). Wait for its answer; it says what happened.'
        : 'An earlier browser_handle_dialog is answering this dialog. Wait a moment, then look at the tab before you act again.' };
  }
  // R173 (Opus H1, MAALT): en AABEN «Leave site?» blev besvaret accept af et handle_dialog() uden argumenter - siden blev
  // forladt uden leave_page, mod reglen for en armering. Samme regel her, lige foer der ville blive sendt.
  if (boks.type === 'beforeunload' && action === 'accept' && forlad !== true) {
    return { ok: false, error: 'leave-page-required', ...dialogFelter(boks), sent: false,
      note: 'A "Leave site?" is open on this tab, and accepting it leaves the page and loses anything unsaved on it. Nothing ' +
        'was answered. Pass action: "dismiss" to stay (loses nothing), then ask the user with browser_ask_user, which cannot be shown ' +
        'while the dialog is open. If they agree, do the action again and accept with leave_page: true.' };
  }
  // #90 (1.36, arasmileska): et handle_dialog() uden action accepterede en aaben confirm («Delete this item?») og svarede en
  // prompt. Kun en alert (der kun har OK) besvares uden action.
  if (!valgt && (boks.type === 'confirm' || boks.type === 'prompt')) return handlingKraevet(boks);
  const lukket = new Promise((r) => { boks.vedLukket = r; });
  dialogSvar(tabId, boks, action === 'accept', promptText, 'handle_dialog');
  await venteMedFrist(lukket, NAV_FRISTER.luk);
  if (boks.mistet === 'tab-closed') return { ok: false, error: 'tab-closed', ...dialogFelter(boks), note: 'The tab was closed while its dialog was open.' };
  if (!boks.lukket) return dialogUbekraeftet(boks);
  const forlod = boks.type === 'beforeunload' && boks.lukket.result;
  return { ok: true, ...dialogFelter(boks), action: boks.lukket.result ? 'accept' : 'dismiss', answered_by: 'handle_dialog',
    ...(boks.type === 'beforeunload' ? { note: forlod
      ? 'The page was left. The navigation it was holding back now continues; read the tab (browser_list_tabs) to see where it went.'
      : 'Stay: the tab is still on the page.' } : {}) };
}

// ── #69 (1.30.3): browser_navigate i en eksisterende fane, trin 0-10 i designet ───────────
// Fejlsvarene siger altid `sent` (er adressen sendt til Chrome?), og hvad agenten kan goere.
const NAV_NOTER = {
  'navigation-in-progress': 'Another browser_navigate is still working in this tab (op_id). Nothing was sent. Wait for its ' +
    'answer before you navigate again, and do not resend the address blindly.',
  'navigation-in-progress-svar': 'An earlier answer to a dialog on this tab (from browser_navigate or browser_handle_dialog) ' +
    'has not been confirmed by Chrome yet, and Chrome gives no way to aim it at one dialog: it could land on the dialog this ' +
    'navigation opens. Nothing was sent. Try again in a moment. The tab stays held until Chrome answers, the debugger ' +
    'detaches or the tab closes; browser_reattach_debugger releases it.',
  'dialog-open': 'A dialog is open on this tab, and nothing was sent. For "Leave site?" (dialog_type beforeunload) the page ' +
    'may hold unsaved work: dismiss it first with browser_handle_dialog (staying loses nothing), then ask the user with ' +
    'browser_ask_user, which cannot be shown while the dialog is open. If they agree to leave, navigate again with ' +
    'leave_page: true.',
  'dialog-open-sent': 'The address was sent, and the page then opened a dialog that is not "Leave site?" (dialog_type). It ' +
    'was not answered. Answer it with browser_handle_dialog, then read the tab before you navigate again.',
  'tab-not-responding': 'Chrome did not answer on this tab within the time limit: a busy page, or a dialog Chrome does not ' +
    'show us (one that opened before anything listened). Nothing was sent. Try again in a moment; if it keeps happening, ' +
    'ask the user (browser_ask_user) to look at the tab, or open the address in a new tab with new_tab: true.',
  'navigation-failed': 'Chrome refused the navigation (detail), and the tab is where it was.',
  'session-changed': 'Another call changed this session\'s active tab while this one waited for Chrome (it switched to, ' +
    'opened or closed a tab), so nothing was sent. Check the tabs with browser_list_tabs, then call again if you still need to.',
  'no-active-tab': 'This session has no active tab (the tab it worked in was closed), and nothing was sent: the call did not ' +
    'guess which of the session\'s other tabs to use (detail lists them). Call browser_switch_tab with the tab you mean and ' +
    'navigate again, or pass new_tab: true.',
  'session-langsom': 'Chrome took longer than the time limit to report this session\'s tabs, and nothing was sent. Try ' +
    'again in a moment; if it keeps happening, ask the user (browser_ask_user) to look at Chrome.',
  'beforeunload-blocked': 'The page asked "Leave site?" and the answer was Stay (answered_by), so the tab is still on url. ' +
    'The page may hold unsaved work: ask the user with browser_ask_user whether to leave it. If they say yes, call ' +
    'browser_navigate again with leave_page: true.',
  'navigation-unconfirmed': 'The address was sent, but no load was proven in time. The navigation may still complete ' +
    'later (pending_url). Do not send it again blindly: read the tab first (browser_list_tabs or browser_get_page_content).',
  'tab-closed': 'The tab was closed while the navigation was in progress (Chrome no longer has a tab with this id).',
};

// Forbeholdet foer loftet: ventningen slutter saa meget foer, at de sidste opslag (fanens adresse i svaret, CAPTCHA-kontrollen)
// ogsaa naar inden for det.
function navForbehold() { return Math.min(500, Math.floor(NAV_FRISTER.loft / 10)); }

// Chrome's error page is 'complete' on the requested address too, so a load is also checked against the tab's top frame.
const navFejlKoder = new Map();   // tabId -> net::ERR_ code of the tab's last failed top-level navigation
chrome.webNavigation.onErrorOccurred?.addListener((d) => { if (d && d.frameId === 0) navFejlKoder.set(d.tabId, String(d.error || '')); });
async function ikkeIndlaest(tabId, url, adresse, ms) {
  if (String(url).startsWith('about:')) return null;
  const f = await venteMedFrist(Promise.resolve(chrome.webNavigation.getFrame({ tabId, frameId: 0 })).catch(() => null), ms);
  if (!f || f === FRIST_UDLOEB || !f.errorOccurred) return null;
  const kode = navFejlKoder.get(tabId);
  if (kode === 'net::ERR_ABORTED') return null;   // nothing replaced the page (a download, an empty answer)
  const ramme = await hovedRamme(tabId);
  if (ramme && !ramme.unreachableUrl && !/^chrome-error:/.test(ramme.url || '')) return null;   // cut off in the middle, but shown
  return { ok: false, error: 'page-not-loaded', sent: true, tab_id: tabId, requested_url: url, url: adresse,
    ...(kode ? { chrome_error: kode } : {}),
    note: 'The address was sent, but the page did not load: the tab shows Chrome\'s error page (chrome_error). Nothing on it ' +
      'can be read or used. Check the address, then navigate again with browser_navigate.' };
}
// Chrome's own text for a call on its error page says nothing about what to do.
function fejlsideRaad(tekst) {
  return /^(Error: )?Frame with ID \d+ is showing error page/i.test(String(tekst || ''))
    ? 'The page in this tab did not load (Chrome shows its error page), so this call could not run on it. Check the address and ' +
      'navigate again with browser_navigate.'
    : tekst;
}

// One line of browser_console_logs from a Runtime event (null for any other event).
function konsolLinje(method, ep) {
  const vaerdi = (a) => {
    if (typeof a.somTekst === 'string') return a.somTekst;
    if (a.value !== undefined) return typeof a.value === 'object' ? JSON.stringify(a.value) : String(a.value);
    const felter = a.preview?.properties;
    if (felter && a.subtype !== 'error') {
      const dele = felter.map((f) => (a.subtype === 'array' ? f.value : `${f.name}: ${f.value}`)).join(', ') + (a.preview.overflow ? ', …' : '');
      return a.subtype === 'array' ? `[${dele}]` : `${a.className && a.className !== 'Object' ? a.className + ' ' : ''}{${dele}}`;
    }
    return String(a.unserializableValue ?? a.description ?? a.type ?? '');
  };
  const kort = (t) => (t.length > 2000 ? t.slice(0, 2000) + '…' : t);
  if (method === 'Runtime.consoleAPICalled') {
    return { type: ep.type, text: kort((ep.args || []).map(vaerdi).join(' ')), timestamp: ep.timestamp };
  }
  if (method === 'Runtime.exceptionThrown') {
    const d = ep.exceptionDetails || {};
    return { type: 'error', text: kort([d.text, d.exception ? vaerdi(d.exception) : ''].filter(Boolean).join(' ')), timestamp: ep.timestamp };
  }
  return null;
}

async function navigerIFanen(port, session, tab, params, navSlut = null) {
  const url = String(params.url);
  const s = dialogFane(tab.id);
  const svar = (error, ekstra = {}) => ({ ok: false, error, tab_id: tab.id, requested_url: url, ...ekstra,
    note: NAV_NOTER[ekstra.__note || error] + (ekstra.__tillaeg || '') });
  // Trin 0: ingen overhaling - heller ikke af et tabs.update, Chrome endnu ikke har svaret paa efter et loft (Astra R107).
  if (s.ejer) return rens(svar('navigation-in-progress', { sent: false, op_id: s.ejer.opId, pending_url: s.ejer.sent ? s.ejer.url : null }));
  if (s.uafgjort) {
    return rens(svar('navigation-in-progress', { sent: false, op_id: s.uafgjort.opId, pending_url: s.uafgjort.url, may_complete_later: true }));
  }
  // R108 (Astra 2): et af vores egne dialogsvar er stadig undervejs - det kunne lande paa denne navigations boks.
  if (s.udestaaende.size) {
    return rens(svar('navigation-in-progress', { __note: 'navigation-in-progress-svar', sent: false, op_id: null, pending_url: s.pendingUrl,
      detail: 'an earlier answer to a dialog on this tab has not been confirmed by Chrome yet' }));
  }
  // Trin 1: ejerskab tages synkront, foer foerste await.
  const ejer = { opId: 'nav-' + (++naesteNavOp), sent: false, url, leave: params.leave_page === true, vaek: null, bokse: [] };
  s.ejer = ejer;
  try {
    return rens(await navigerSomEjer(port, session, tab, url, s, ejer, svar, navSlut));
  } finally {
    if (s.ejer === ejer) s.ejer = null;
    ejer.vaek = null;
    if (ejer.net) {   // raekke 2.4, T8: navigate's Network slukkes (netSluk lader det vaere under en optagelse eller et wait_for_network)
      const n = (netVenter.get(tab.id) || 1) - 1;
      if (n > 0) netVenter.set(tab.id, n); else netVenter.delete(tab.id);
      netSluk(tab.id);
    }
  }
}

// Interne hjaelpefelter (__note, __tillaeg) forlader aldrig udvidelsen.
function rens(r) {
  if (r && typeof r === 'object') { delete r.__note; delete r.__tillaeg; }
  return r;
}

async function navigerSomEjer(port, session, tab, url, s, ejer, svar, navSlut) {
  const slut = navSlut ?? Date.now() + NAV_FRISTER.loft;
  // R109 (Astra 2): hvert ventepunkt er under samme frist. Ventningen slutter et forbehold foer loftet, saa de sidste opslag
  // (fanens adresse i svaret, CAPTCHA-kontrollen) ogsaa naar inden for det; succes afgoeres aldrig efter slutVent.
  const slutVent = slut - navForbehold();
  const tilbage = (ud = slutVent) => Math.max(0, ud - Date.now());
  // Fanen, som Chrome ser den nu: et objekt, null (fanen findes ikke) eller undefined (Chrome svarede ikke i tide).
  const fane = async (ud = slut) => {
    const r = await venteMedFrist(chrome.tabs.get(tab.id).catch(() => null), tilbage(ud));
    return r === FRIST_UDLOEB ? undefined : r;
  };
  // En ventende adresse, fanen allerede staar paa, venter ikke laengere.
  if (s.pendingUrl && String(tab.url || '') === s.pendingUrl) s.pendingUrl = null;
  // Trin 2: lytteren kender en aaben boks.
  if (s.boks) return svar('dialog-open', { sent: false, ...dialogFelter(s.boks), pending_url: s.pendingUrl });

  // Trin 3: debuggeren. Kan den ikke tilknyttes (chrome:// m.fl.), navigeres som foer - men uden dialoger i syne, og
  // aldrig med ok:true uden bevist indlaesning.
  let medDebugger = true;
  let attachFejl = null;
  const tilknyttet = await venteMedFrist(debuggerAttach(tab.id).then(() => true, (e) => e), tilbage());
  if (tilknyttet === FRIST_UDLOEB) {
    // R110 (Astra 2): en boks, koordinatoren saa aabne imens, er forklaringen - som ved porten.
    if (s.boks) return svar('dialog-open', { sent: false, ...dialogFelter(s.boks), pending_url: s.pendingUrl });
    return svar('tab-not-responding', { sent: false, detail: 'attaching the debugger did not finish in time' });
  }
  if (tilknyttet !== true) { medDebugger = false; attachFejl = tilknyttet?.message || String(tilknyttet); }
  if (s.lukketFane) return svar('tab-closed', { sent: false });
  if (medDebugger) {
    // Trin 4: porten. Svarer Page.enable, stod der ingen boks aaben i det oejeblik (maalt F4: den haenger bag en boks).
    let r;
    try {
      r = await venteMedFrist(cdpSend(tab.id, 'Page.enable', {}), Math.min(NAV_FRISTER.port, tilbage()));
    } catch (e) {
      if (erCdpFrist(e)) r = FRIST_UDLOEB;
      else return svar('navigation-failed', { sent: false, detail: e?.message || String(e) });
    }
    if (s.lukketFane) return svar('tab-closed', { sent: false });
    if (r === FRIST_UDLOEB) {
      // R108 (Opus): en boks, koordinatoren saa aabne, mens porten ventede, er forklaringen - sig det.
      if (s.boks) return svar('dialog-open', { sent: false, ...dialogFelter(s.boks), pending_url: s.pendingUrl });
      return svar('tab-not-responding', { sent: false, ...(s.pendingUrl ? { pending_url: s.pendingUrl } : {}) });
    }
    // Raekke 2.4, T8 (udloeseren for Basic auth): Network kun, mens navigate koerer, saa en 401 med Basic kan ses. Taelles i #134's
    // netVenter og slukkes i navigerIFanen's finally. Direkte og uden await: navigate maa ikke vente paa Network (en aaben boks).
    ejer.net = true;
    netVenter.set(tab.id, (netVenter.get(tab.id) || 0) + 1);
    try { Promise.resolve(chrome.debugger.sendCommand({ tabId: tab.id }, 'Network.enable', {})).catch(() => {}); } catch { /* ingen forbindelse */ }
  }

  // R75/R76 (Astra, maalt i model): en 'complete' taeller kun, naar navigationen er set begynde ('loading'), den gamle side
  // allerede var faerdig, da adressen blev sendt, eller adressen er den oenskede - ellers kan den vaere den gamle sides.
  // Haendelserne opfanges fra foer afsendelsen, saa en side fra cachen, samme adresse eller et fragment ikke venter.
  const foer = await fane(slutVent);
  if (foer === undefined) {
    if (s.boks) return svar('dialog-open', { sent: false, ...dialogFelter(s.boks), pending_url: s.pendingUrl });
    return svar('tab-not-responding', { sent: false, detail: 'Chrome did not report the tab in time' });
  }
  if (s.lukketFane || !foer) return svar('tab-closed', { sent: false });
  // Trin 5: en boks, der aabnede, mens porten ventede, eller lige efter - sidste tjek foer afsendelsen, i samme tur.
  if (s.boks) return svar('dialog-open', { sent: false, ...dialogFelter(s.boks), pending_url: s.pendingUrl });
  // R109 (Astra 1): et dialogsvar, der opstod under klargoeringen (fx en armering forbrugt paa en anden boks), kunne
  // lande paa denne navigations boks. Ogsaa det gentjekkes her, i samme tur som afsendelsen.
  if (s.udestaaende.size) {
    return svar('navigation-in-progress', { __note: 'navigation-in-progress-svar', sent: false, op_id: null, pending_url: s.pendingUrl,
      detail: 'an earlier answer to a dialog on this tab has not been confirmed by Chrome yet' });
  }
  const obs = { loading: false, completes: 0, completeUrl: '', gammelKlar: foer.status === 'complete', gammelUrl: String(foer.url || '') };
  const awaitingRealUrl = !url.startsWith('about:');
  let vaekker = null;
  const vaek = () => { const v = vaekker; vaekker = null; if (v) v(); };
  // Venter til en haendelse vaekker loekken eller tiden er gaaet - og rydder sit ur, saa intet ur haenger efter svaret.
  const sov = (ms) => new Promise((r) => {
    const ur = setTimeout(() => { vaekker = null; r(); }, Math.max(0, ms));
    vaekker = () => { clearTimeout(ur); r(); };
  });
  ejer.vaek = vaek;
  let minBoks = null;
  let bevist = false;
  let bevisFane = null;
  const opd = (tabId, info, t) => {
    if (tabId !== tab.id) return;
    if (info.status === 'loading') obs.loading = true;
    if (info.status === 'complete') { obs.completes++; obs.completeUrl = String((t && t.url) || info.url || ''); }
    vaek();
  };
  chrome.tabs.onUpdated.addListener(opd);
  const upd = { status: 'venter', fejl: null };
  try {
    // Trin 6: adressen sendes. Afvisningen afventes og slugs aldrig (Astra R107: et afvist tabs.update gav ok:true).
    ejer.sent = true;
    let updLoefte;
    try { updLoefte = Promise.resolve(chrome.tabs.update(tab.id, { url })); } catch (e) { updLoefte = Promise.reject(e); }
    updLoefte.then(() => { upd.status = 'ok'; vaek(); }, (e) => { upd.status = 'afvist'; upd.fejl = e?.message || String(e); vaek(); });

    let tjekket = 0;
    for (;;) {
      if (s.lukketFane) return svar('tab-closed', { sent: true });
      // Trin 7-8: en boks, der aabnede, efter at adressen var sendt. Koordinatoren har allerede valgt svareren og lagt
      // boksen paa ejeren - ogsaa en boks, der aabnede og lukkede, mens loekken ventede paa et opslag.
      if (ejer.bokse.length) minBoks = ejer.bokse[ejer.bokse.length - 1];
      const stay = ejer.bokse.find((b) => b.type === 'beforeunload' && b.lukket && b.lukket.result === false);
      if (stay) {
        const nu = await fane();
        return svar('beforeunload-blocked', { sent: true, url: nu?.url ?? null, answered_by: stay.besvaretAf });
      }
      if (minBoks && !minBoks.lukket) {
        // R108 (Astra 6): den ventende adresse gemmes ved hver uafklaret afgang med sent:true.
        if (minBoks.mistet) { s.pendingUrl = url; return dialogUbekraeftet(minBoks, { sent: true, tab_id: tab.id, requested_url: url, pending_url: url }); }
        if (!minBoks.besvaretAf) {
          s.pendingUrl = url;
          return svar('dialog-open', { __note: 'dialog-open-sent', sent: true, ...dialogFelter(minBoks), pending_url: url,
            url: (await fane())?.url ?? null });
        }
        // R108 (Astra 3): ventetiden paa Closed er ogsaa inden for det samlede loft.
        const rest = Math.min(minBoks.svaretVed + NAV_FRISTER.luk, slutVent) - Date.now();
        if (rest <= 0) {
          s.pendingUrl = url;
          return dialogUbekraeftet(minBoks, { sent: true, tab_id: tab.id, requested_url: url, pending_url: url,
            ...(Date.now() >= slutVent ? { may_complete_later: true } : {}) });
        }
        await sov(rest);
        continue;
      }
      // Trin 9: bevist indlaesning. R108 (Astra 1): den gamle sides 'complete' med den gamle adresse er intet bevis, og
      // succes kraever et tabs.update, Chrome har taget imod (ikke afvist, ikke stadig ubesvaret).
      if (obs.completes > tjekket) {
        tjekket = obs.completes;
        const nu = await fane(slutVent);
        if (nu === undefined) continue;                     // intet svar i tide: loftet nedenfor afgoer
        if (!nu) return svar('tab-closed', { sent: true });
        const nuUrl = String(nu.url || '');
        const indlaest = !awaitingRealUrl || (nu.status === 'complete' && !nuUrl.startsWith('about:blank'));
        const nyNok = obs.loading || obs.completeUrl === url || nuUrl === url || (obs.gammelKlar && nuUrl !== obs.gammelUrl);
        // R109 (Astra 2): opslaget er bundet af fristen, og succes afgoeres kun foer den (se loftet nedenfor).
        if (indlaest && nyNok) { bevist = true; bevisFane = nu; }
        continue;
      }
      // Trin 6: Chrome afviste adressen, foer nogen boks aabnede.
      if (upd.status === 'afvist' && !minBoks) return svar('navigation-failed', { sent: false, detail: upd.fejl });
      // Trin 10: loftet - FOER succes, saa succes aldrig afgoeres efter fristen.
      const rest = slutVent - Date.now();
      if (rest > 0 && bevist && upd.status === 'ok') break;
      if (rest <= 0) {
        s.pendingUrl = url;
        if (upd.status === 'venter') {
          const uafgjort = { opId: ejer.opId, url };
          s.uafgjort = uafgjort;
          updLoefte.catch(() => {}).finally(() => { if (s.uafgjort === uafgjort) s.uafgjort = null; });
        }
        return svar('navigation-unconfirmed', { sent: true, may_complete_later: true, pending_url: url,
          url: (await fane())?.url ?? null,
          ...(medDebugger ? {} : { detail: attachFejl, __tillaeg: ' The debugger could not attach to this tab, so a ' +
            '"Leave site?" dialog here cannot be seen or answered: if one is on screen, ask the user (browser_ask_user).' }) });
      }
      await sov(rest);
    }
  } finally {
    chrome.tabs.onUpdated.removeListener(opd);
  }

  // Bevist: samme svar som foer, nu med ok:true og - hvis en boks blev besvaret undervejs - hvem der svarede.
  s.pendingUrl = null;
  skiftAktiv(session, tab.id);
  persistSessions();
  // R109: fanen, som beviset saa den - intet nyt, ubegraenset opslag efter fristen.
  const updated = bevisFane;
  const fejlet = await ikkeIndlaest(tab.id, url, updated.url, tilbage(slut));
  if (fejlet) return fejlet;
  // R108 (Astra 3): CAPTCHA-kontrollen ligger inden for loftet. Naar den ikke naar frem, siger svaret det - ellers ville
  // en oversprunget kontrol ligne «ingen CAPTCHA».
  const captcha = await venteMedFrist(captchaEfterBevis(tab.id, updated), tilbage(slut));
  const result = { ok: true, title: updated.title, url: updated.url, tab_id: tab.id, session: session.label };
  if (captcha === FRIST_UDLOEB) result.captcha_checked = false;
  if (minBoks) { result.answered_by = minBoks.besvaretAf; result.dialog_type = minBoks.type; }
  if (captcha && captcha.found) {
    result.captcha_detected = captcha.types.join(', ');
    result.hint = `CAPTCHA detected: ${captcha.types.join(', ')}. Use browser_solve_captcha to handle it.`;
  } else if (captcha && captcha.invisible) result.captcha_invisible = captcha.invisible.join(', ');
  return result;
}

function dialogUbekraeftet(boks, ekstra = {}) {
  return { ok: false, error: 'dialog-unconfirmed', ...dialogFelter(boks), answered_by: boks.besvaretAf,
    ...(boks.mistet ? { detail: boks.mistet === 'debugger-detached' ? 'the debugger detached from the tab' : boks.mistet } : {}),
    ...(boks.svarFejl ? { answer_error: boks.svarFejl } : {}),
    ...ekstra,
    note: 'The dialog was answered, but Chrome did not confirm that it closed. Nothing more was sent. Look at the tab ' +
      '(browser_screenshot or browser_list_tabs) before you act again; if a dialog is still on screen, ask the user ' +
      '(browser_ask_user) to answer it in Chrome.' };
}

// Fylder sessions-kortet fra lageret UDEN at filtrere paa om fanerne stadig findes.
//
// `restoreSessions()` dropper sessioner uden GYLDIGE faner (`validTabIds.size > 0`), og i
// `tabs.onRemoved` er den fane vi lige har mistet netop den der ville goere sessionen
// ugyldig. Bruger man restoreSessions dér, forsvinder praecis den session man skal handle
// paa. Samme faelde som i alarm-lytteren, og derfor samme svar: laes lageret raat.
async function hydrerSessionerRaat() {
  if (sessions.size) return;
  const { sessions: gemte } = await chrome.storage.local.get({ sessions: {} });
  for (const [port, d] of Object.entries(gemte)) {
    const p = Number(port);
    if (sessions.has(p)) continue;
    sessions.set(p, {
      tabIds: new Set(d.tabIds || []),
      activeTabId: d.activeTabId ?? null,
      egneVinduer: new Set((Array.isArray(d.egneVinduer) ? d.egneVinduer : []).filter(Number.isInteger)),   // 1.37 (row 8.1, round 2b): same trap as egetNavn
      groupId: d.groupId ?? null,
      color: d.color,
      label: d.label,
      egetNavn: d.egetNavn === true,   // #91 (R186): uden den skriver naeste persistSessions maerket som false
      klient: klientNavn(d.klient),   // 1.36 (review 7/12): samme faelde - uden den skriver naeste persistSessions programmet som null
      nummer: d.nummer ?? null,
      pid: d.pid ?? null,
      keepTabs: d.keepTabs === true,   // #95: samme faelde som egetNavn - uden den skriver naeste persistSessions kontakten som false
      beholdt: d.beholdt === true,   // #95 review: samme faelde
      ...generationFraLager(d),
    });
  }
}

chrome.tabs.onRemoved.addListener((tabId, info) => {
  optFaneLukket(tabId);   // #133: den optagne fane er lukket
  emuRyd(tabId, false).catch(() => {});   // #132: en lukket fane har ingen emulering at huske
  afvaebnDialog(tabId, 'the tab was closed before any dialog appeared');
  dialogFaneMistet(tabId, true);
  const lukketAfAgenten = agentLukkedeFaner.delete(tabId);
  debuggerAttached.delete(tabId);
  annulleretRyd(tabId);   // 1.37 (row 8.1)
  netOptagelser.delete(tabId);   // #134: en lukket fanes optagelse (med dens adresser og headere) gemmes ikke
  // MAALT 8/9 (#15): loekken herunder loeb SYNKRONT paa `sessions`. Vaekker eventet en
  // suspenderet service-worker, er kortet tomt, loekken koerer nul gange, og hverken
  // nedlukningen eller fristen bliver sat — porten holdes saa til 4-timers-tomgangen.
  // Agentens egen close_tab ramte det ikke (den kommer som mcp_command, der vaekker og
  // gendanner foerst). Det var specifikt MENNESKET der lukkede den sidste fane, senere.
  (async () => {
  await hydrerSessionerRaat();
  for (const [port, session] of sessions) {
    // 1.37 (row 8.1, round 2b): a window the session opened itself is forgotten when it closes (its last tab goes with isWindowClosing).
    if (info && info.isWindowClosing === true && session.egneVinduer && session.egneVinduer.delete(info.windowId)) persistSessions();
    if (!session.tabIds.has(tabId)) continue;
    session.tabIds.delete(tabId);
    // R173: en OAuth-popup, udvidelsen selv gjorde aktiv, lukkede sig selv - tilbage til aabneren, hvis den stadig er
    // sessionens og popuppen stadig var den aktive fane (agenten havde ikke selv skiftet).
    // R174 (Astra): ikke naar agenten selv lukkede popuppen - saa gaelder no-active-tab som ved enhver anden af dens lukninger.
    if (session.tilbageTil && session.tilbageTil.popup === tabId) {
      const aabner = session.tilbageTil.aabner;
      session.tilbageTil = null;
      if (!lukketAfAgenten && session.activeTabId === tabId && session.tabIds.has(aabner)) { skiftAktiv(session, aabner); persistSessions(); }
    }
    if (session.tabIds.size === 0 && session.beholdt === true) {   // ogsaa en parkeret: den beholder maerket
      // #95 review: en parkeret eller beholdt session (ingen forbindelse) er slut, naar mennesket lukker dens sidste fane.
      sessions.delete(port);
      persistSessions();
      continue;
    }
    if (session.tabIds.size === 0 && !lukketAfAgenten) {
      // Last tab closed — tell offscreen to terminate the MCP server.
      // Resulting WS-close triggers the existing session_disconnect → releaseSession path.
      frivilligtFrigivet.set(port, session.gen ?? null);
      chrome.runtime.sendMessage({ type: 'terminate_mcp_session', port, gen: session.gen ?? null }).catch(() => {});
    } else if (session.tabIds.size === 0) {
      // ── Agenten lukkede selv sin sidste fane (MAALT 7/9-2026) ────────────────
      // Her stod der intet, og det var med vilje: en agent der lukker en fane midt i
      // et forloeb skal ikke miste browseren. Men serverens EGEN instruks siger til
      // hver eneste agent: "ALWAYS close tabs when done". Hver velopdragen chat endte
      // altsaa med at holde sin port til 4-timers-tomgangen udloeb — den dokumenterede
      // god-praksis slog oprydningen ihjel, og 20 porte kunne staa optaget af chats
      // der for laengst var faerdige.
      //
      // Nu: fem minutters henstand. Kommer der en ny fane inden da, aflyses den
      // (se getSessionTab). Sker der intet, bedes serveren slippe porten — den DOER
      // ikke, saa chatten kan hente browseren tilbage naar som helst.
      //
      // chrome.alarms og ikke setTimeout: en MV3-service-worker suspenderes, og en
      // timer ville forsvinde med den.
      chrome.alarms.create(`frigiv-${port}`, { delayInMinutes: 5 });
      persistSessions();
    } else {
      persistSessions();
    }
  }
  })().catch(() => {});
});

// Physical-key `code` for a character, US layout. We used to build this as
// `Key${char.toUpperCase()}`, which is only correct for letters: "1" became "Key1",
// "@" became "Key@", " " became "Key ". Frameworks that branch on event.code —
// masked inputs, shortcut handlers, several React form libraries — see an unknown
// code and drop the keystroke, so typing an email or URL misbehaved on strict SPAs.
// Shifted symbols report the code of the physical key they sit on ("@" is Digit2).
const CDP_CHAR_CODES = {
  // R125 (Astra/Opus): "\n" og "\t" har ingen code - de er ikke Enter- eller Tab-tasten (se fysiskTast og typeCharsAttached,
  // der indsaetter kontroltegn som tekst), og en side, der lytter paa e.code === 'Enter', maa ikke udloeses af en vaerdi.
  ' ': 'Space',
  '-': 'Minus', '_': 'Minus', '=': 'Equal', '+': 'Equal',
  '[': 'BracketLeft', '{': 'BracketLeft', ']': 'BracketRight', '}': 'BracketRight',
  '\\': 'Backslash', '|': 'Backslash', ';': 'Semicolon', ':': 'Semicolon',
  "'": 'Quote', '"': 'Quote', ',': 'Comma', '<': 'Comma',
  '.': 'Period', '>': 'Period', '/': 'Slash', '?': 'Slash',
  '`': 'Backquote', '~': 'Backquote',
  '!': 'Digit1', '@': 'Digit2', '#': 'Digit3', '$': 'Digit4', '%': 'Digit5',
  '^': 'Digit6', '&': 'Digit7', '*': 'Digit8', '(': 'Digit9', ')': 'Digit0',
};
function cdpCodeForChar(ch) {
  if (ch >= 'a' && ch <= 'z') return `Key${ch.toUpperCase()}`;
  if (ch >= 'A' && ch <= 'Z') return `Key${ch}`;
  if (ch >= '0' && ch <= '9') return `Digit${ch}`;
  // Unknown (accented letters, CJK, emoji): omit it. CDP accepts a missing code,
  // and an omitted code is honest where a fabricated one is actively misleading.
  return CDP_CHAR_CODES[ch] || '';
}

// #76 (arasmileska): den fysiske tast for en tast eller et tegn - code, tastkode (keyCode) og om Shift holdes nede. Brugt
// af ALLE steder, der sender et tastetryk over CDP (press_key, fill's tegn-for-tegn-skrivning, rydning, Tab, PageUp/Down),
// saa siden ser det samme som fra et rigtigt US-tastatur. Uden tastkode faar keydown keyCode 0, og et tag-felt, der lytter
// paa keyCode 188, faar aldrig sit komma. Et skiftet tegn ("<", "@") er samme tast med Shift holdt nede. Store bogstaver
// faar IKKE Shift her (det har press_key aldrig givet dem). "\n", "\r" og "\t" faar ingen tastkode og ingen code - og fill
// sender dem slet ikke som taster, men som indsat tekst (typeCharsAttached, R126): som taster sendte "\r" formularen, "\t"
// flyttede fokus, og "\n" forsvandt (MAALT i Chrome).
const NAVNGIVNE_TASTKODER = {
  Backspace: 8, Tab: 9, Enter: 13, Shift: 16, Control: 17, Alt: 18, Escape: 27, Space: 32,
  PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46,
  // Insert and F1-F24 reached the page as keyCode 0 (measured in real Chrome, 25/12). They get the Windows code only, see tastkodeFelter.
  Insert: 45, ...Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['F' + (i + 1), 112 + i])),
};
const TEGN_TASTKODER = { Space: 32, Comma: 188, Period: 190, Minus: 189, Equal: 187, Semicolon: 186, Quote: 222,
  Slash: 191, Backslash: 220, BracketLeft: 219, BracketRight: 221, Backquote: 192 };
const SKIFTEDE_TEGN = '<>?:"{}|_+~!@#$%^&*()';
function fysiskTast(key) {
  // R125 (Astra): et tegn er ét kodepunkt - ogsaa et uden for BMP ("😀" er to UTF-16-enheder). Kun et navn som "Enter",
  // "ArrowDown" eller "F5" er sin egen code; alt andet uden for US-tabellen faar ingen code, aldrig sig selv.
  if (typeof key !== 'string' || [...key].length !== 1) {
    const navn = typeof key === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(key);
    return { code: navn ? key : '', vk: navn ? NAVNGIVNE_TASTKODER[key] : undefined, shift: false };
  }
  const code = cdpCodeForChar(key);
  const vk = /^Key[A-Z]$/.test(code) ? code.charCodeAt(3)
    : /^Digit\d$/.test(code) ? code.charCodeAt(5)
    : TEGN_TASTKODER[code];
  return { code, vk, shift: SKIFTEDE_TEGN.includes(key) };
}
// press_key: a single character, or a key name in any letter case. null = not a key (nothing is sent).
const TASTENAVNE = [...Object.keys(NAVNGIVNE_TASTKODER), 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'Pause', 'PrintScreen', 'ContextMenu', 'Help', 'Clear',
  ...('Fn FnLock Hyper Super Symbol Copy CrSel Cut EraseEof ExSel Paste Redo Undo Accept Again Attn Cancel Execute Find Finish Play Props Select ZoomIn ZoomOut ' +
    'BrightnessDown BrightnessUp Eject LogOff Power PowerOff Hibernate Standby WakeUp Compose Convert NonConvert Dead Process ModeChange KanaMode KanjiMode ' +
    'Close New Open Print Save SpellCheck MailForward MailReply MailSend').split(' '),
];
function tastNavn(key) {
  if (typeof key !== 'string' || !key) return null;
  if ([...key].length === 1 || !/^[ -~]+$/.test(key) || /^(Media|AudioVolume|Browser|Launch|Microphone)[A-Z][A-Za-z0-9]+$/.test(key)) return key;
  return TASTENAVNE.find((n) => n.toLowerCase() === key.toLowerCase()) || null;
}
// CDP-felterne for tastkoden (tomt, naar tasten ingen har).
// Insert and F1-F24 without a native code: on a Mac the same numbers are other keys (116 is Page Up there).
function tastkodeFelter(vk) { return vk ? { windowsVirtualKeyCode: vk, ...(vk === 45 || (vk >= 112 && vk <= 135) ? {} : { nativeVirtualKeyCode: vk }) } : {}; }

// Types text as individual key events. Assumes the debugger is already attached —
// debuggerType() is the public wrapper that manages attach/detach.
// R127: hvilket slags felt har fokus lige nu? 'tekst' (textarea eller contenteditable: et linjeskift er tekst), 'linje'
// (et <input>: et linjeskift sender formularen) eller 'ukendt' (en iframe, intet felt, eller kunne ikke laeses). Gennem aabne
// shadow roots til det element, der faktisk har fokus. Et linjeskift skrives kun ved 'tekst'.
async function linjeFelt(tabId) {
  const svar = await evalAttached(tabId, `(() => { /* bmcpLinjeFelt */
    let a = document.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    // R130 (Opus, MAALT i Chrome): paa en XHTML-side er tagName "textarea" med smaa bogstaver - navnet sammenlignes derfor
    // uden hensyn til store og smaa bogstaver (localName, ellers tagName).
    const navn = a ? String(a.localName || a.tagName || '').toLowerCase() : '';
    if (!a || navn === 'iframe' || navn === 'frame') return 'ukendt';
    if (navn === 'textarea' || a.isContentEditable) return 'tekst';
    // R138 (Opus, MAALT i Chrome): mellemrumstasten klikker en knap, sender med en submit-knap og saetter et kryds. Kun et
    // tekst-input faar linjeskiftet som mellemrum ('linje'); alt andet ('ukendt') faar intet.
    if (navn === 'input') {
      const type = String(a.type || 'text').toLowerCase();
      return ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(type) ? 'linje' : 'ukendt';
    }
    return 'ukendt';
  })()`).catch(() => 'ukendt');
  return svar === 'tekst' || svar === 'linje' ? svar : 'ukendt';
}

async function typeCharsAttached(tabId, text) {
  const linjeskift = { somTekst: 0, somMellemrum: 0, udeladt: 0 };   // R130/R138: hvordan linjeskiftene blev skrevet (svaret siger det)
  // MAALT i aegte headless Chrome (4044388): "hej 😀 👍🏽 é" endte som "hej �� ���� é" - hver UTF-16-halvdel blev sendt som
  // sit eget tegn. Ét tastetryk pr. KODEPUNKT; "👍🏽" (to kodepunkter) og "👩‍💻" (tre) bliver til det rigtige i feltet.
  const tegn = [...String(text)];
  // #76: tastkode og Shift fra den fysiske tast (fysiskTast) - teksten er stadig tegnet selv.
  const tastTegn = async (char) => {
    const { code, vk, shift } = fysiskTast(char);
    const mods = shift ? { modifiers: 8 } : {};
    await tastParAttached(tabId,
      { text: char, key: char, ...(code ? { code } : {}), unmodifiedText: char, ...tastkodeFelter(vk), ...mods },
      { key: char, ...(code ? { code } : {}), ...tastkodeFelter(vk), ...mods });
  };
  for (let i = 0; i < tegn.length; i++) {
    const char = tegn[i];
    // R126 (Opus, MAALT i Chrome): "\t" kom frem som Tab og flyttede fokus, "\r" sendte formularen, og "\n" forsvandt i en
    // textarea. Et kontroltegn er tekst i vaerdien, ikke en tast: det indsaettes som tekst og kan hverken sende eller flytte.
    if (char < ' ') {
      if (char === '\r' || char === '\n') {
        // MAALT i Chrome (R126): et ENKELT "\n" eller "\r" indsat i et <input> sender formularen (som Enter), og "\r" + "\n"
        // hver for sig giver to linjeskift i en textarea. Et linjeskift er ét: "\r\n" og "\r" bliver "\n". R127 (Astra): det
        // aktive felt laeses ved HVERT linjeskift (fokus kan skifte undervejs), og linjeskiftet skrives kun i en textarea eller
        // et contenteditable-felt; i et enkeltlinje-input, i en iframe eller naar feltet ikke kan laeses, udelades det.
        if (char === '\r' && tegn[i + 1] === '\n') continue;
        // R130 (Opus): udeladt limede det ord sammen ("a\nb" -> "ab"); et mellemrum holder dem adskilt og sender ingen formular.
        // MAALT i Chrome (R130): et felt, der kun tager tastet input, afviste et INDSAT mellemrum - her tastes det som
        // mellemrumstasten, ligesom de andre tegn (et mellemrum sender ingen formular).
        // R138 (Opus): kun i et tekst-input - fokus kan hoppe til en knap eller et afkrydsningsfelt midt i skrivningen, og der
        // trykker mellemrumstasten paa det. Andre steder (knap, afkrydsning, ramme, ukendt) udelades linjeskiftet, og svaret siger det.
        const felt = await linjeFelt(tabId);
        if (felt === 'linje') {
          await tastTegn(' ');
          linjeskift.somMellemrum++;
          continue;
        }
        if (felt !== 'tekst') { linjeskift.udeladt++; continue; }
        await cdpSend(tabId, 'Input.insertText', { text: '\n' });
        linjeskift.somTekst++;
        continue;
      }
      await cdpSend(tabId, 'Input.insertText', { text: char });
      continue;
    }
    await tastTegn(char);
    // Human-like typing: random 30-120ms, occasional longer pause
    const pause = (i > 0 && i % (7 + Math.floor(Math.random() * 5)) === 0)
      ? 150 + Math.random() * 200  // thinking pause every ~10 chars
      : 30 + Math.random() * 90;   // normal keystroke
    await new Promise(r => setTimeout(r, pause));
  }
  return linjeskift;
}

// R125 (Astra, MAALT i model; Opus i Chrome): skrives der tegn for tegn, maales ogsaa om tasterne NAAEDE siden (samme
// lytter som press_key, i udvidelsens egen verden). Et tomt felt bagefter er ikke bevis for at intet kom frem: et tag-felt
// goer teksten til et tag og tommer feltet. Uden beviset raadede svaret agenten til at proeve igen - og saa kom tagget to gange.
async function skrivTegnMedBevis(tabId, text) {
  const forventet = [...String(text)].find((c) => c >= ' ');
  const bevis = forventet ? await armerTastBevis(tabId, forventet).catch(() => null) : null;
  const linjeskift = await typeCharsAttached(tabId, text);
  const levering = bevis ? await laesTastBevis(tabId, bevis, { enhverTast: true }) : { landed: null };
  return { ...levering, linjeskift };
}

async function debuggerType(tabId, text) {
  await debuggerAttach(tabId);
  try {
    return await skrivTegnMedBevis(tabId, text);
  } finally {
    await debuggerDetach(tabId);
  }
}

// Svaret naar feltet er tomt efter en skrivning. `landed`: naaede tasterne siden (true), ikke (false), uvist (null).
// Raadet om at proeve igen gives KUN, naar intet naaede frem.
// R127 (MAALT i Chrome): en vaerdi af KUN linjeskift i et felt, der ikke tager linjeskift (linjeFelt), skrives slet ikke - saa
// er et tomt felt det rigtige udfald, ikke en fejl, og intet blev sendt, der kunne sende formularen.
// R130 (Opus i Chrome, Astra i model): noten sagde «this field takes none ... left out ... Nothing was sent» - ogsaa i en
// textarea, hvor "\n" BLEV sendt, og siden afviste det. Noten siger nu, hvordan linjeskiftene faktisk blev sendt (som linjeskift
// i et tekstfelt, som mellemrum i et felt uden linjeskift), og at feltet ikke tog dem.
function kunLinjeskiftSvar(ekstra, ls) {
  const somMellemrum = !!(ls && ls.somMellemrum && !ls.somTekst);
  const udeladt = ls && ls.udeladt ? ls.udeladt : 0;
  // R138: blev de alle udeladt, er intet sendt - og et tomt felt er netop det.
  if (udeladt && !(ls.somMellemrum || ls.somTekst)) {
    return { ok: true, ...ekstra, differs: true, value: '', actual: '', line_breaks_left_out: udeladt,
      note: 'The value holds only line breaks, and they were left out: the tool did not recognise the focused element as a text ' +
        'field (a button, a checkbox, a frame, or an element it could not read), so nothing was sent.' };
  }
  return { ok: true, ...ekstra, differs: true, value: '', actual: '',
    ...(somMellemrum ? { line_breaks_as_spaces: ls.somMellemrum } : {}),
    ...(udeladt ? { line_breaks_left_out: udeladt } : {}),
    note: 'The value holds only line breaks. They were sent ' +
      (somMellemrum ? 'as spaces (this field takes no line breaks: a single-line text input)'
        : 'as line breaks') + ', but the field is empty afterwards: the field did not take them.' };
}

// R130: blev linjeskift skrevet som mellemrum, siger svaret det - og er det den eneste forskel, skyder noten ikke aendringen
// paa siden («formatted»): det var vaerktoejet, der skrev mellemrummet.
function medLinjeskift(svar, oensket, ls) {
  if (!svar || !ls || (!ls.somMellemrum && !ls.udeladt) || svar.line_breaks_as_spaces || svar.line_breaks_left_out) return svar;
  const n = ls.somMellemrum || 0;
  const u = ls.udeladt || 0;
  const saetninger = [];
  if (n) saetninger.push((n === 1 ? 'A line break was typed as a space' : `${n} line breaks were typed as spaces`) +
    ': this field is a single-line text input, and a line break there could submit the form.');
  // R138 (Opus): en knap, et afkrydsningsfelt eller en ramme faar hverken linjeskift eller mellemrum - mellemrumstasten ville trykke paa dem.
  if (u) saetninger.push((u === 1 ? 'A line break was left out' : `${u} line breaks were left out`) +
    ': the tool did not recognise the focused element as a text field (a button, a checkbox, a frame, or an element it could ' +
    'not read), and a ' +
    'key there could press it.');
  const saetning = saetninger.join(' ');
  const normal = String(oensket).replace(/\r\n?/g, '\n');
  const forventet = u && !n ? normal.replace(/\n/g, '') : normal.replace(/\n/g, ' ');
  const kunDet = !ls.somTekst && !(n && u) && typeof svar.actual === 'string' && svar.actual === forventet;
  return { ...svar, ...(n ? { line_breaks_as_spaces: n } : {}), ...(u ? { line_breaks_left_out: u } : {}),
    note: kunDet || !svar.note ? saetning : `${svar.note} ${saetning}` };
}
const kunLinjeskift = (v) => /[\r\n]/.test(String(v)) && String(v).replace(/[\r\n]/g, '') === '';

function tomtFeltSvar(ekstra, landed, ikkeLeveretNote) {
  if (landed === true) {
    return { ok: true, ...ekstra, differs: true, keys_delivered: true, value: '', actual: '',
      note: 'The tool saw keys arrive, but the field is empty afterwards. Either the page turned the text into something ' +
            'else - a tag or chip input makes it a tag and clears the field - or it rejected the keys (a field that blocks ' +
            'typing, a length limit, a field that takes only digits). Check the page before typing it again: repeating it ' +
            'may add it twice.' };
  }
  if (landed === null) {
    return { ok: false, ...ekstra, error: 'field-is-empty', value: '', actual: '', keys_delivered: null,
      note: 'The field was empty after the write, and whether the keys arrived could not be measured (the page may also ' +
            'have navigated). Check the page first: it may have handled the text (a tag or chip input turns it into a tag ' +
            'and clears the field) or rejected it. Only if nothing happened there: the tab may be in the background - call ' +
            'browser_switch_tab, then type it again.' };
  }
  return { ok: false, ...ekstra, error: 'field-is-empty', value: '', actual: '', keys_delivered: false, note: ikkeLeveretNote };
}

// ── Naar en dialog kan aabne midt i klikket (MAALT 24/8) ─────────────────────
//
// Et confirm() fryser rendereren, og Chrome svarer ALDRIG paa den CDP-kommando der
// udloeste det. Maalt: browser_click haengte i 25,9 sekunder og gav aldrig svar —
// mens dialogen faktisk BLEV besvaret af den armerede haandtering (siden rapporterede
// window.__svar === true). Klikket var altsaa leveret; kun svaret var vaek.
//
// Er der armeret en dialog paa fanen, venter vi derfor kun kort. Kommer der intet
// svar, ER klikket leveret — det er jo netop dét der aabnede dialogen.
// #100 (Aras, 7/11; MAALT 10/11 i 1.33: laast i 4 af 4): uden armering ventede afsendelsen paa et svar, Chrome aldrig
// giver, mens en confirm() holder rendereren - og alt efter klikket haengte. Nu ses en NY, ubesvaret boks paa fanen
// (dialogKoordinator saetter den, naar Page-domaenet er slaaet til - se slaaSideDomaeneTil), og afsendelsen svarer straks.
function nyUbesvaretBoks(tabId, foer) {
  const b = dialogFaner.get(tabId)?.boks;
  return b && b !== foer && !b.lukket && !b.armering && !b.besvaretAf ? b : null;
}
function dialogKlikVurdering(tabId, dialogBoks, fallbackFired = false, stop = null) {
  // #100: svaret skal beskrive boksen som den staar NAAR svaret skrives - ikke som den saa ud, da vi fangede den.
  // TRE udfald, ikke to (panelet, runde 1b):
  //   staar     -> nutid med dialog_open, saa agenten kan besvare den.
  //   uafgjort  -> vi har SENDT et svar, som Chrome ikke har bekraeftet (besvaretAf uden lukket), eller
  //                fejlfinderen faldt af (mistet === 'debugger-detached'). Dialogen kan stadig staa paa
  //                skaermen, og vores vaerktoejer kan ikke naa den - samme sandhed som reattach_debugger
  //                selv skriver. At kalde det «vaek» var en loegn i den dyre retning.
  //   vaek      -> lukket, eller fanen lukket: datid, uden raad.
  // Og boksen laeses FORFRA: lukkes boks1 midt i klikket, mens siden aabner boks2, er det boks2 der staar nu.
  // Foer svarede vi paa den gamle reference - «den er vaek, svar den ikke igen» - mens boks2 holdt fanen.
  const nu = dialogFaner.get(tabId)?.boks || null;
  // onDetach(target_closed) afklarer fanens eksistens asynkront; eventet alene beviser kun frakobling.
  const bortfald = stop === 'tab-closed' || stop === 'debugger-detached';
  const mistet = bortfald ? stop : dialogBoks.mistet;
  const aaben = !bortfald && nu && !nu.lukket && !nu.besvaretAf && !nu.mistet ? nu : null;
  const uafgjort = !aaben && !dialogBoks.lukket && mistet !== 'tab-closed' &&
    (dialogBoks.besvaretAf || mistet === 'debugger-detached');
  return { landed: null, fallbackFired, unverified: true, dialog: true,
    ...dialogFelter(aaben || dialogBoks),
    ...(aaben
      ? { dialogInfo: { type: aaben.type, message: aaben.message } }
      : uafgjort
        ? { dialogUafgjort: true, dialogType: dialogBoks.type }
        : { dialogLukket: true, dialogType: dialogBoks.type }) };
}
async function dispatchTaalmodigt(tabId, params) {
  const foer = dialogFaner.get(tabId)?.boks || null;
  const armeret = armeredeDialoger.has(tabId);
  let faerdig = false, svar, fejl;
  const kald = cdpSend(tabId, 'Input.dispatchMouseEvent', params)
    .then((r) => { faerdig = true; svar = r; }, (e) => { faerdig = true; fejl = e; });
  const t0 = Date.now();
  while (!faerdig) {
    const b = nyUbesvaretBoks(tabId, foer);
    if (b) return { __dialogBlokerede: true, boks: b };
    if (armeret && Date.now() - t0 >= 1200) return { __dialogBlokerede: true };
    await Promise.race([kald, new Promise((r) => setTimeout(r, 40))]);
  }
  const b = nyUbesvaretBoks(tabId, foer);
  if (b) return { __dialogBlokerede: true, boks: b };
  if (fejl) { if (armeret) return undefined; throw fejl; }
  return svar;
}

// #100: Page-domaenet skal vaere slaaet til, FOER et input kan aabne en dialog - ellers kommer
// Page.javascriptDialogOpening aldrig, og boksen kan ikke besvares (se :7945).
//
// Det slaas til i debuggerAttach, paa den session der lige er oprettet. Her stod foer et Set pr. fane plus
// et kald paa hvert inputsted, og panelet MAALTE hullet: Chrome sender intet onDetach for VORES egen
// frakobling (R108), saa efter browser_reattach_debugger sagde cachen «slaaet til», mens den nye CDP-session
// havde domaenet slaaet fra. Dialogopdagelsen var dermed blind praecis naar en agent havde kaldt reattach for
// at komme fri af en kilet fane - altsaa #100 igen, i den sti man griber efter som udvej.
// Uden cache kan det ikke ske. Det er ogsaa ordret det sted, rapportoeren bad om: «when the debugger attaches».
// #100 (panelet, runde 1b): da en dialog holdt siden under efterkontrollen, svarede vi bart `dialog: true`.
// Det faldt igennem til den gamle tekst «Answer the dialog with browser_handle_dialog» - netop det raad, der paa
// en fane, hvor vi IKKE kan se nogen boks, armerer et nyt 30-sekunders vindue og dermed kan auto-besvare den
// NAESTE dialog. Kender koordinatoren boksen, navngives den; goer den ikke, siger svaret rent ud, at dialogen
// ikke kan identificeres - saa agenten beder brugeren i stedet for at svare i blinde.
function staaendeBoks(tabId) {   // the known dialog of the tab, if it still waits for an answer (not answered, closed or lost)
  const b = dialogFaner.get(tabId)?.boks || null;
  return b && !b.lukket && !b.besvaretAf && !b.mistet ? b : null;
}
function dialogHolderSiden(tabId) {
  const staar = staaendeBoks(tabId);
  return { landed: null, fallbackFired: false, unverified: true, dialog: true,
    ...(staar ? { dialogInfo: { type: staar.type, message: staar.message } } : { dialogUkendt: true }) };
}

async function slaaSideDomaeneTil(tabId) {
  // Her stod en kortslutning: «staar der allerede en ubesvaret boks, saa spring Page.enable over,
  // for den svarer foerst naar boksen er besvaret». Den er FJERNET, og det er en rettelse, ikke et tab.
  //
  // MAALT (panelets sonde, efterproevet): en session, der frigives uden at fanen kan lukkes (#13), kobler
  // fejlfinderen fra UDEN at Chrome sender onDetach - og boksen bliver staaende i koordinatoren uden at
  // blive markeret `mistet`. Ved naeste tilkobling saa kortslutningen en «staaende» boks og sprang enable
  // over. For altid. Den nye CDP-session havde dermed Page slaaet FRA, javascriptDialogOpening fyrede
  // aldrig, og #100 var tilbage ad en tredje vej - indfoert af selve rettelsen.
  //
  // Kortslutningen var kun noedvendig, da kaldet blev AWAITET paa hvert inputsted, hvor 3 sekunders
  // ophold var en reel pris. Her afventes det ikke: haenger enable bag en boks, venter ingen paa den,
  // og naar boksen besvares, bliver domaenet slaaet til. Det er praecis det, vi vil have.
  // cdpMedFrist, ikke cdpSend: cdpSend kalder debuggerAttach, og vi staar inde i den.
  const r = await venteMedFrist(cdpMedFrist(tabId, 'Page.enable', {}).then(() => true, () => false), 3000);
  return r === true;
}

// MAALT 28/8: `dispatchTaalmodigt` ovenfor lukkede deadlocken paa museklikket, men
// settle-opslaget i step 3 er OGSAA et renderer-kald — og maalingen viste at det er
// PRAECIS der klikket haenger (HAENGER@step3-settle). Deadlocken var kun lukket paa
// hovedstien.
//
// Foerste forsoeg gjorde kuren betinget af at vi kunne SE en dialog (armeret, eller en
// dispatch der blokerede). Den betingelse holder ikke: dispatchen kan naa at blive
// kvitteret, og lytteren kan naa at afvaebne, FOER rendereren gaar i staa. Saa faldt vi
// tilbage i det ubeskyttede kald og hang alligevel — maalt.
//
// Derfor er fristen nu betingelsesloes. Opslaget er et par linjers synkron JS: svarer
// rendereren, er den tilbage paa millisekunder. Bruger den over tre sekunder, er den
// blokeret — ikke langsom. Saa svarer vi aerligt i stedet for at vente i 30.
// Et klik der aabnede en dialog ER landet, saa framework-fallbacken skal ikke fyre oveni.
async function evaluerTaalmodigt(tabId, params, ms = 3000) {
  let faerdig = false;
  const kald = cdpSend(tabId, 'Runtime.evaluate', params)
    .then((r) => { faerdig = true; return r; })
    .catch((e) => { faerdig = true; return { __fejl: String(e?.message || e) }; });
  await Promise.race([kald, new Promise((r) => setTimeout(r, ms))]);
  if (faerdig) return kald;
  return { result: { value: { landed: true, fallbackFired: false, rendererSvarede: false, observeret: false } } };
}

// Én regel for om et klik landede - brugt af click, click_xy og select_option. Astra, tredje runde:
// select_option havde stadig den gamle ("ikke falsk" = landet), saa et unknown klik blev til ok:true.
function klikLandede(r) {
  return r?.landed === true || r?.detached === true;
}

// Teksten der foelger med et unknown klik. Staar ét sted, fordi den skal vaere ens for click, click_xy og select_option -
// tre kaldesteder med den samme regel har foer drevet fra hinanden (select_option havde den gamle i to udgaver).
const UVIST_NOTE = 'The click was sent, and the page changed on mousedown - but not from the click itself. That may be a ripple, and it may be a menu that opens on mousedown. Check the state before clicking again: a second click closes a menu that is already open.';
const IRAMME_NOTE = 'The click went into a frame (an iframe), and the page around it cannot see what happened inside. ' +
  'It may have landed: check the frame before clicking again (browser_select_frame reads inside it).';
const UVERIFICERET_NOTE = 'The mouse button was sent, but the page could not be read afterwards; its address had not changed when checked. ' +
  'The click may have landed. Check the state before clicking again.';
const NYT_DOKUMENT_NOTE = 'The mouse button was sent, and the page then loaded a new document at the same address. A reload by the page itself looks like that too, ' +
  'so whether the target got the click cannot be told. Read the page before clicking again.';

// MAALT 12/9 af Astra: der er TO uvisheds-kanaler - `unknown` (kun mousedown aendrede noget) og `uverificeret`
// (settle-opslaget fejlede uden navigation, men museknappen ER sendt). Rettelsen roerte kun den foerste, saa den anden
// gav stadig et bart ok:false hvor 1.29.0 gav ok:true - og et bart nej faar agenten til at klikke igen.
// Betingelsen spoerger derfor paa landed === null, ikke paa ét flag: en fremtidig tredje kanal er daekket fra dag ét.
// MAALT 19/9: `note` kan nu gives af kalderen. Uden det laante select-grenens tredje udfald
// UVERIFICERET_NOTE, som siger "Museknappen blev sendt, men siden kunne ikke laeses bagefter".
// Begge dele er forkerte for en select: der er ingen museknap, og siden BLEV laest - det er
// netop derfor vi ved at noget flyttede sig. En rigtig dom med en forkert begrundelse sender
// laeseren det forkerte sted hen, og det er den samme fejlklasse som resten af 1.29.2.
function uvisVurdering(r, egenNote) {
  if (!r || r.landed !== null) return null;
  if (egenNote) return { maybe_landed: true, note: egenNote };
  if (r.unknown) return { maybe_landed: true, note: UVIST_NOTE };
  if (r.unverified && r.dialog && r.dialogInfo) return { maybe_landed: true, dialog_open: { type: r.dialogInfo.type, message: r.dialogInfo.message }, note: 'A ' + (r.dialogInfo.type ? r.dialogInfo.type + ' ' : '') + 'dialog opened from the click and is waiting for an answer. The page is paused until it is answered: call browser_handle_dialog (accept or dismiss) now, then check the state before clicking again.' };
  if (r.unverified && r.dialog && r.dialogLukket) return { maybe_landed: true, note: 'A ' + (r.dialogType ? r.dialogType + ' ' : '') + 'dialog opened from the click and was already closed or answered before this reply was written, so whether the target got the click cannot be told. It is gone - do not answer it again; read the state before clicking again.' };
  if (r.unverified && r.dialog && r.dialogUafgjort) return { maybe_landed: true, note: 'A ' + (r.dialogType ? r.dialogType + ' ' : '') + 'dialog opened from the click, and whether it is still on screen cannot be told: the answer sent for it was never confirmed, or the debugger came off the tab. If the page is still frozen, these tools cannot reach that dialog - ask the user (browser_ask_user) to answer it in Chrome. Do not arm browser_handle_dialog blindly: on a tab with no dialog it arms the NEXT one.' };
  if (r.unverified && r.dialog && r.dialogUkendt) return { maybe_landed: true, note: 'A dialog is holding the page, but which one could not be read, so it cannot be answered safely: calling browser_handle_dialog now would arm it for the NEXT dialog instead of answering this one. Ask the user (browser_ask_user) to answer it in Chrome, then check the state before clicking again.' };
  if (r.unverified && r.dialog) return { maybe_landed: true, note: 'A dialog opened during the click, and the page could not be read while it was open, so whether the target got the click cannot be told. Answer the dialog with browser_handle_dialog, then check the state before clicking again.' };
  if (r.unverified) return { maybe_landed: true, note: r.nytDokument ? NYT_DOKUMENT_NOTE : UVERIFICERET_NOTE };
  if (r.iRamme) return { maybe_landed: true, note: IRAMME_NOTE };
  if (r.udskiftetMaal) return { maybe_landed: true, note: 'The page replaced the target while the mouse was on it (for instance on the press), so whether the new element got the click cannot be told. Check the state before clicking again.' };
  if (r.ingenHaendelse) return { maybe_landed: true, note: 'The click was sent, but no mouse event reached the page around the target - it may have gone into a frame, or a listener on the window stopped it. Check the state before clicking again.' };
  if (r.slipAndetSted) return { maybe_landed: true, note: 'The press reached the target, but the page moved the release elsewhere (a menu or backdrop that opened on the press, or a drag), so whether the click completed cannot be told. Check the state before clicking again.' };
  if (r.forfaderUdenBevis) return { maybe_landed: true, note: 'The click reached an element around the target that listens for clicks itself, not the target; whether that was the target\'s action cannot be told. Check the state before clicking again.' };
  if (r.stoppetUndervejs) return { maybe_landed: true, note: 'The click reached the page, but something on the way stopped it before the target - the page may have acted on it itself. Check the state before clicking again.' };
  return { maybe_landed: true, note: 'The action was sent, but its effect could not be confirmed. Check the state before repeating it.' };
}

// MAALT 10/9 af Astra (anden runde): et settle-opslag der FEJLEDE gav null, og null blev til ok:true.
// Men den hyppigste grund til at opslaget fejler er at klikket navigerede - det er en virkning, og agenten
// maa ikke faa at vide at den skal klikke igen.
// Tredje runde: "detached", "closed" og "Cannot find" er IKKE bevis for navigation - afkobling sker ogsaa
// naar nogen aabner DevTools. Bevis er nu: fanen er lukket, adressen er skiftet, eller JavaScript-konteksten
// blev revet ned (det sker kun naar dokumentet blev udskiftet). Alt andet er unknown og siges som unknown.
async function tolkManglendeSettle(tabId, settle, urlFoer) {
  const fejl = settle?.__fejl || 'the settle lookup returned nothing';
  const fane = await chrome.tabs.get(tabId).catch(() => null);
  const urlEfter = fane?.url ?? null;
  const kontekstVaek = /Execution context was destroyed|Cannot find context with specified id|Inspected target navigated/i.test(fejl);
  if (!fane || (urlFoer && urlEfter && urlEfter !== urlFoer) || kontekstVaek) {
    return { landed: false, fallbackFired: false, detached: true, navigated: true };
  }
  return { landed: null, fallbackFired: false, unverified: true, fejl };
}

// The guard is gone when the lookup ran in another document - usually the one the click itself opened.
async function tolkForsvundenVagt(tabId, svar, urlFoer, dokFoer, navFoer) {
  const fane = await chrome.tabs.get(tabId).catch(() => null);
  if (!fane) return { landed: false, fallbackFired: false, detached: true, navigated: true };
  const landet = { landed: true, fallbackFired: false, detached: true, navigated: true, url: fane.url };
  const grunde = navSiden(tabId, navFoer).filter((n) => n.grund && n.frameId === dokFoer?.id).map((n) => n.grund);
  if (grunde.length && grunde.every((g) => /^(metaTagRefresh|httpHeaderRefresh)$/.test(g))) return svar;   // the page refreshed itself
  if (urlFoer && fane.url && fane.url !== urlFoer) return { ...landet, note: 'The page moved to a new address after the click was sent.' };
  const nu = dokFoer?.loaderId ? await hovedRamme(tabId) : null;
  if (!nu?.loaderId || nu.loaderId === dokFoer.loaderId) return svar;
  // Same address: only a link or form navigation that Chrome reported ties the new document to the click.
  const klikNav = navSiden(tabId, navFoer).some((n) => n.frameId === dokFoer.id && /^(anchorClick|formSubmission)/.test(n.grund));
  if (klikNav) return { ...landet, note: 'A link or form navigation loaded a new document at the same address.' };
  return { ...svar, nytDokument: true };
}

async function debuggerClick(tabId, x, y, bundet = false) {
  await debuggerAttach(tabId);
  // Er museknappen sendt ned, kan klikket vaere landet - saa maa en fejl bagefter ikke fore til et klik til.
  let trykSendt = false;
  let vagtArmet = false;
  try {
    // R64 (Opus' ramme.html, maalt i Chrome 9/10): et klik paa en iframe gaar ind i rammens eget dokument, som lytteren her
    // ikke ser. Betalingsknappen i rammen fik klikket, svaret var ok:false, og reserven sendte et klik til. Nu: ingen reserve,
    // og svaret er uvist (iRamme), saa agenten tjekker rammen i stedet for at klikke igen.
    // R67 (Astra, maalt i model): en fremmed ramme, der kom foran EFTER trykket (sendt > 0), gav «stoppet undervejs» og
    // ikke covered. Ligger der en fremmed ramme i punktet, og naaede klikket ikke maalet, er svaret nu altid covered + uvist.
    // R65 (Opus, maalt i Chrome): testen saa paa det fundne maal, ikke paa det trykket ramte - en div om en betalingsramme
    // (som Stripe) og en fremmed iframe, der kom frem over maalet, gav stadig et syntetisk klik nr. 2. Nu: saa vagten ingen
    // haendelse overhovedet, er der ingen reserve; ligger der en ramme i punktet, er den maalets (uvist) eller fremmed (covered).
    // R64: `bundet` = klikket hoerer til et element, resolveElement lige har fundet. Vagten i siden binder haendelserne til
    // det (armerMaalVagt). Ligger noget andet i punktet nu, sendes intet. Kan vagten ikke armeres, sendes intet (R70).
    // Med vagten svarer efterkontrollen ud fra vagten alene (blokeret, ingen haendelse, naaet maalet, udskiftet, stoppet
    // undervejs), og reserven naas aldrig - saa den kan ikke ramme et overlay, der kom frem efter opslaget.
    if (bundet) {
      const vagt = await armerMaalVagt(tabId, x, y, VAGT_KLIK);
      if (vagt && vagt.daekket) return { landed: false, fallbackFired: false, blokeret: vagt.daekket, foerSendt: true };
      if (vagt && vagt.vaek) return { landed: false, fallbackFired: false, vaek: true };
      vagtArmet = !!(vagt && vagt.armet);
      // R70 (Astra, maalt i model): uden armeret vagt faldt klikket tilbage paa 1.30.1's bevis (en lytter paa dokumentet), der
      // saa et klik, siden stoppede foer maalet, og gav ok:true, eller et nej efter en handling og et syntetisk klik til. Et
      // bundet klik sendes derfor kun med vagten; kan den ikke armeres, sendes intet.
      if (!vagtArmet) return { landed: false, fallbackFired: false, ikkeArmeret: true };
    }
    // Adressen foer klikket - et skift bagefter er bevis for en virkning (se tolkManglendeSettle).
    const urlFoer = (await chrome.tabs.get(tabId).catch(() => null))?.url ?? null;
    const dokFoer = vagtArmet ? await hovedRamme(tabId) : null;
    const navFoer = navNr(tabId);
    // 0. Capture the DEEPEST target element under the point BEFORE dispatching.
    //    Web-components (Google Ads <button-panel>, Material Web) keep their real
    //    <button> inside an (open) shadow root, so we pierce shadow roots to reach
    //    it. We stash it on window so the framework fallback (step 3) can verify it
    //    is still connected — if the trusted click already navigated/re-rendered,
    //    the ref is detached and we must NOT re-fire (avoids mis-clicks on the new
    //    view / double-submits).
    await cdpSend(tabId, 'Runtime.evaluate', {
      expression: `(() => {
        let el = document.elementFromPoint(${x}, ${y});
        let host = el;
        for (let i = 0; i < 20 && host && host.shadowRoot; i++) {
          const inner = host.shadowRoot.elementFromPoint(${x}, ${y});
          if (!inner || inner === host) break;
          el = inner; host = inner;
        }
        window.__bmcpClickTarget = el || null;
        // FIX-13: watch whether the trusted click (step 2) actually lands on the target,
        // so step 3's framework-fallback does NOT double-fire on elements that stay
        // connected (toggles, checkboxes, add-to-cart, form fields).
        window.__bmcpClicked = false;
        try { window.__bmcpClickListener && document.removeEventListener('click', window.__bmcpClickListener, true); } catch (e) {}
        window.__bmcpClickListener = (ev) => {
          try {
            const t = ev.target;
            if (el && (t === el || el.contains(t) || (ev.composedPath && ev.composedPath().includes(el)))) {
              window.__bmcpClicked = true;
            }
          } catch (e) {}
        };
        document.addEventListener('click', window.__bmcpClickListener, true);
      })()`,
    });
    // 1. mouseMoved first (triggers hover state, required by some frameworks)
    let dialogBoks = null;
    const saaDialog = (r) => { if (!dialogBoks && r && r.__dialogBlokerede && r.boks) dialogBoks = r.boks; return r; };
    saaDialog(await dispatchTaalmodigt(tabId, {
      type: 'mouseMoved', x, y,
    }));
    await new Promise(r => setTimeout(r, 30));
    // 2. mousePressed + mouseReleased. The `buttons` bitmask (1 while pressed,
    //    0 on release) plus a small press→release gap are REQUIRED for Chrome to
    //    synthesize a *trusted* 'click' from the pair. Without them, web-components
    //    that gate on the trusted click event (Google Ads, Material Web) never fire.
    trykSendt = true;
    // Astra, tredje runde: fejlede mousePressed EFTER at vaere leveret, blev mouseReleased aldrig sendt,
    // og siden stod tilbage med knappen nede (drag-tilstand). Knappen slippes nu altid.
    let trykFejl = null;
    try {
      saaDialog(await dispatchTaalmodigt(tabId, {
        type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1,
      }));
      await new Promise(r => setTimeout(r, 30));
    } catch (e) { trykFejl = e; }
    try {
      saaDialog(await dispatchTaalmodigt(tabId, {
        type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1,
      }));
    } catch (e) { trykFejl = trykFejl || e; }
    // #100: en dialog, klikket aabnede, holder siden. Ingen opslag i siden nu (de haenger til den er besvaret), og ingen
    // reserve. Svaret er uvist med dialogen navngivet, saa agenten kalder browser_handle_dialog i stedet for at vente.
    if (dialogBoks) {
      vagtArmet = false;
      // target_closed fjerner tilkoblingen straks; tabs.get kan stadig vente paa at afklare fanen.
      const stop = !debuggerAttached.has(tabId) ? (dialogBoks.mistet || 'debugger-detached') : null;
      return dialogKlikVurdering(tabId, dialogBoks, false, stop);
    }
    if (trykFejl) throw trykFejl;
    // 3. Framework fallback — only if the captured target is STILL connected (i.e.
    //    the trusted click in step 2 did not already handle it). Settle delay lets
    //    SPA re-renders (Google Ads) detach the element first. Fires a full pointer
    //    + mouse sequence on the shadow-pierced target, then React/Angular handlers.
    await new Promise(r => setTimeout(r, 120));
    // MAALT 9/9-2026: oprydningen (removeEventListener + delete) laa FOER reserveloesningen
    // fyrede. Derfor kunne intet observere om det syntetiske klik virkede, og udtrykket
    // svarede landed:false som et GAET. Paa en div-baseret dropdown betoed det
    // {ok:true, landed:false} og en menu der aldrig aabnede — issue #19.
    // Nu staar lytteren stadig paa document mens reserveloesningen fyrer, og laeses bagefter:
    // det er forskellen paa en maaling og en antagelse. Der ryddes op paa hver udgang.
    // NB: ingen backticks i udtrykket herunder — det ER et template literal.
    const settle = await evaluerTaalmodigt(tabId, {
      returnByValue: true,
      expression: `(() => {
        const el = window.__bmcpClickTarget;
        const vagt = ${vagtArmet} ? window.__bmcpVagt : null;
        const landed = window.__bmcpClicked === true;
        const iMaal = vagt ? (!vagt.urent && ((vagt.naaet && vagt.naaet.click) || 0) > 0) : landed;
        const ryd = () => {
          try { window.__bmcpClickListener && document.removeEventListener('click', window.__bmcpClickListener, true); } catch (e) {}
          try { delete window.__bmcpClickTarget; delete window.__bmcpClicked; delete window.__bmcpClickListener; } catch (e) {}
        };
        if (${vagtArmet} && !vagt) { ryd(); return { landed: null, fallbackFired: false, unverified: true, fejl: 'the guard was gone' }; }
        // Et billigt fingeraftryk af det et klik plejer at aendre: antal noder, synlig tekst,
        // adressen, og om noget er aabnet/valgt. Bevidst groft — det skal kunne tages to gange
        // paa faa millisekunder, ikke beskrive siden.
        // MAALT 11/9 af Astra (R5 F6): tekst og feltvaerdier blev talt i LAENGDE, saa AAAA -> BBBB var
        // usynlig, og et klik der virkede blev meldt som fejl. Nu hashes indholdet (FNV-1a, 32 bit).
        const hash = (s) => {
          let x = 2166136261;
          for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
          return (x >>> 0).toString(36);
        };
        const aftryk = () => {
          try {
            return document.querySelectorAll('*').length + '|' +
                   hash(document.body ? String(document.body.innerText) : '') + '|' +
                   location.href + '|' +
                   document.querySelectorAll('[aria-expanded="true"],[aria-selected="true"],[open],.open,.active').length + '|' +
                   // Astra, anden runde: en afkrydsning eller en feltvaerdi aendrer hverken noder, tekst eller
                   // adresse - saa et klik der VIRKEDE blev meldt som fejl, og et nyt klik ville fortryde det.
                   document.querySelectorAll('input:checked,option:checked').length + '|' +
                   hash(Array.from(document.querySelectorAll('input,textarea,select')).map((e) => String(e.value || '')).join('\0'));
          } catch (e) { return 'aftryk-fejlede'; }
        };
        // R69: uden en armeret vagt vides det ikke, om trykket naaede maalet - null, ikke false (ellers sagde select_option «did not reach it»).
        const trykNaaet = vagt ? (((vagt.naaet && vagt.naaet.pointerdown) || 0) + ((vagt.naaet && vagt.naaet.mousedown) || 0)) > 0 : null;
        if (vagt && vagt.blokeret) { ryd(); return { landed: false, fallbackFired: false, blokeret: vagt.blokeret, delvis: !!vagt.delvis, trykNaaet }; }
        let p = vagt ? document.elementFromPoint(${x}, ${y}) : null;
        for (let i = 0; i < 20 && p && p.shadowRoot; i++) { const n = p.shadowRoot.elementFromPoint(${x}, ${y}); if (!n || n === p) break; p = n; }
        const rammeIPunkt = !!p && /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(p.tagName || '');
        // R68 (Astra, maalt i model): el er det, der laa i punktet ved gemningen - en fremmed iframe, der kom frem foer den,
        // blev regnet for maalets egen. Sammenlign med det fundne maal (vagtens).
        const maalEl = (vagt && vagt.maal) || el;
        let rammeIMaalet = false;
        for (let n = p; n; n = n.parentNode || n.host) if (n === maalEl) { rammeIMaalet = true; break; }
        if (vagt && !iMaal && rammeIPunkt && !rammeIMaalet) {
          ryd();
          return { landed: null, fallbackFired: false, fremmedRamme: { tag: p.tagName, id: p.id || null, text: '' }, trykNaaet };
        }
        if (vagt && vagt.sendt === 0) { ryd(); return { landed: null, fallbackFired: false, trykNaaet, ...(rammeIPunkt ? { iRamme: true } : { ingenHaendelse: true }) }; }
        if (el && /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(el.tagName || '')) { ryd(); return { landed: null, fallbackFired: false, iRamme: true }; }
        if (iMaal) { ryd(); return { landed: true, fallbackFired: false }; }   // FIX-13: trusted click already landed — do NOT double-fire
        if (vagt && vagt.vaek) { ryd(); return { landed: null, fallbackFired: false, udskiftetMaal: true, trykNaaet }; }
        if (vagt && vagt.urent) { ryd(); return { landed: null, fallbackFired: false, slipAndetSted: true, trykNaaet }; }
        if (vagt && vagt.forfader) { ryd(); return { landed: null, fallbackFired: false, forfaderUdenBevis: true, trykNaaet }; }
        if (vagt && vagt.sendt > 0) { ryd(); return { landed: null, fallbackFired: false, stoppetUndervejs: true, trykNaaet }; }
        if (el === null) { ryd(); return { landed: false, fallbackFired: false, intetMaal: true }; }   // intet element under punktet (fx uden for vinduet) - ingen virkning
        if (!el || !el.isConnected) { ryd(); return { landed: false, fallbackFired: false, detached: true }; }   // already navigated/handled — don't double-fire
        const foerAftryk = aftryk();
        const opts = { bubbles: true, cancelable: true, composed: true, view: window, clientX: ${x}, clientY: ${y} };
        // Samme moenster som script-klikket (Astra 11/9): en PointerEvent uden pointerType er ikke en mus.
        const mus = { ...opts, pointerType: 'mouse', isPrimary: true, pointerId: 1, button: 0 };
        try { el.dispatchEvent(new PointerEvent('pointerdown', { ...mus, buttons: 1 })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mousedown', opts));
        try { el.dispatchEvent(new PointerEvent('pointerup', { ...mus, buttons: 0 })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mouseup', opts));
        // MAALT 10/9 i en rigtig browser: her stod BEGGE — dispatchEvent('click') OG el.click().
        // Det er to klik-haendelser. Paa alt hvad der skifter tilstand (dropdowns, faneblade,
        // afkrydsningsfelter, harmonikaer) aabner det foerste og det andet lukker igen, saa
        // resultatet er intet. Det er aarsagen til at issue #19's div-dropdown "aldrig aabnede":
        // den aabnede og lukkede inde i den samme reserveloesning.
        //   ét klik:  aftryk 11|53|…|0 -> 11|69|…|1   (menuen aaben)
        //   to klik:  aftryk 11|53|…|0 -> 11|53|…|0   (tilbage ved start)
        // el.click() foretraekkes, fordi den ogsaa udloeser elementets aktiverings-adfaerd
        // (foelg link, skift afkrydsning) — det goer en syntetisk MouseEvent ikke paalideligt.
        // MAALT 11/9 af Astra (R5 F5): aftrykket til afgoerelsen herunder var foerAftryk fra FOER mousedown.
        // En ripple-node fra mousedown lignede derfor en virkning af el.click(), React blev sprunget over,
        // og svaret blev landed:true med nul handling. Afgoerelsen maaler nu kun hvad el.click() gjorde.
        const foerKlik = aftryk();
        if (typeof el.click === 'function') el.click();
        else el.dispatchEvent(new MouseEvent('click', opts));

        // MAALT 10/9 af Astra (anden runde): React-fiberens onClick blev kaldt UBETINGET efter el.click() -
        // men el.click() udloeser allerede Reacts handler. To koersler, og en toggle endte hvor den startede.
        // Framework-vejene er til elementer hvor det native klik INGEN virkning gav.
        if (aftryk() === foerKlik) {
          // React fiber fallback — find and call onClick handler directly
          const fiberKey = Object.keys(el).find(k => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance'));
          if (fiberKey) {
            let fiber = el[fiberKey];
            for (let i = 0; i < 10 && fiber; i++) {
              if (fiber.memoizedProps?.onClick) { fiber.memoizedProps.onClick(new MouseEvent('click', {bubbles:true})); break; }
              fiber = fiber.return;
            }
          }

          // Angular Material fallback — ripple + internal handlers
          const ngKey = Object.keys(el).find(k => k.startsWith('__ng'));
          if (ngKey || el.getAttribute('ng-click') || el.getAttribute('(click)')) {
            const matRipple = el.closest && el.closest('[mat-button], [mat-raised-button], [mat-icon-button], [mat-fab], mat-checkbox, mat-slide-toggle, mat-radio-button');
            if (matRipple) matRipple.dispatchEvent(new MouseEvent('click', opts));
          }
        }

        // Lytteren kan IKKE bruges her. Den udloeses af enhver dispatch paa maalet, og
        // reserveloesningen dispatcher netop paa maalet — saa flaget ville vaere sandt fordi
        // VI sendte noget, ikke fordi siden reagerede. Reproduceret 9/9 mod et <div> uden
        // nogen handler: foer=false, efter=true.
        // Derfor maales sidens REAKTION i stedet, med samme aftryks-greb som select_option
        // allerede bruger: aendrede noget sig af det et klik plejer at aendre?
        // MAALT 12/9 af Fable (e2e runde 3): her sammenlignedes med aftrykket fra FOER mousedown.
        // Rettelsen af R5 F5 ovenfor gjaldt kun HVILKEN vej der blev proevet, ikke hvad vi SVAREDE. Uden en framework-vej
        // at falde tilbage paa gav en ripple derfor stadig landed:true med nul handling.
        // Tre udfald, ikke to: aendrede klikket (eller framework-vejen) noget, er det landet. Aendrede kun mousedown
        // noget, ved vi det ikke - det kan vaere en ripple, men ogsaa en menu der aabner paa mousedown. Saa siges der
        // hverken ja eller nej: landed null bliver til maaske_landet hos kalderen, med den maalte tilstand.
        const efterAftryk = aftryk();
        const klikketVirkede = efterAftryk !== foerKlik;
        const kunMousedown = !klikketVirkede && foerKlik !== foerAftryk;
        ryd();
        return {
          landed: kunMousedown ? null : klikketVirkede,
          ...(kunMousedown ? { unknown: true } : {}),
          // 1.37 (round 3, R1): the fingerprints (aftrykFoer/aftrykEfter) are NOT part of the answer. Their last part is a 32-bit hash of every
          // field's value on the page: on a tab where the person typed a one-time code into the only field, the code can be worked out from it.
          // They served the decision above and nothing else; no tool, test or page reads them from an answer.
          fallbackFired: true,
        };
      })()`,
    });
    const vaerdi = settle?.result?.value ?? null;

    // MAALT 28/8: uden det her svarede klikket 5,5 sek FOER dialogen var besvaret, saa
    // den NAESTE kommando ramte en stadig frossen side og ventede 15 sek forgaeves.
    // Svarede rendereren ikke, ER der en dialog i vejen — saa vent til den er ude af
    // verden, foer vi melder klikket faerdigt. Sidebonus: kalderen faar en side der
    // rent faktisk er klar til naeste skridt.
    if (vaerdi && vaerdi.rendererSvarede === false) {
      const loefte = dialogLoefter.get(tabId);
      if (loefte) {
        await Promise.race([loefte, new Promise((r) => setTimeout(r, 8000))]);
        dialogLoefter.delete(tabId);
      }
    }
    // R67 (Opus, maalt i Chrome): et slip, siden flyttede, aabnede en alert; efterkontrollen kunne ikke laese vagten, mens
    // dialogen holdt siden, og faldt tilbage til landed:true - selv om klikket aldrig naaede maalet. Med vagten armet er det
    // nu uvist.
    if (vagtArmet && vaerdi && vaerdi.rendererSvarede === false) return dialogHolderSiden(tabId);
    if (vaerdi?.fejl === 'the guard was gone') return await tolkForsvundenVagt(tabId, vaerdi, urlFoer, dokFoer, navFoer);
    return vaerdi ?? await tolkManglendeSettle(tabId, settle, urlFoer);
  } catch (e) {
    if (trykSendt && e && typeof e === 'object') e.trykSendt = true;
    throw e;
  } finally {
    if (vagtArmet) await laesMaalVagt(tabId);
    await debuggerDetach(tabId);
  }
}

async function debuggerFocus(tabId, selector) {
  await debuggerAttach(tabId);
  try {
    const { root } = await cdpSend(tabId, 'DOM.getDocument', {});
    const { nodeId } = await cdpSend(tabId, 'DOM.querySelector', {
      nodeId: root.nodeId, selector,
    });
    if (!nodeId) throw new Error('Element not found: ' + selector);
    await cdpSend(tabId, 'DOM.focus', { nodeId });
    return nodeId;
  } catch (e) {
    await debuggerDetach(tabId);
    throw e;
  }
}

// Runtime.evaluate that leaves attach state alone. debuggerEval() detaches in its
// finally, which would pull the debugger out from under a fill that is mid-flight.
async function evalAttached(tabId, expression) {
  const result = await cdpSend(tabId, 'Runtime.evaluate', { expression, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || 'Script execution failed');
  }
  return result.result?.value;
}

// CSS viewport and devicePixelRatio for a screenshot. Page.captureScreenshot returns DEVICE
// pixels, but browser_click_xy takes CSS pixels. Measured 2026-10-04 at devicePixelRatio 1.65
// (display scaling 150 % x page zoom 110 %): a position read off the image and passed to
// click_xy missed by ~450 px, and click_xy still answered landed:true. Read through CDP, so it
// also works where page scripts are blocked. Best-effort: a screenshot never fails because of it.
function pngSize(dataUrl) {
  try {
    const b64 = String(dataUrl || '').replace(/^data:image\/png;base64,/, '');
    const bin = atob(b64.slice(0, 44));   // signature (8) + IHDR length/type (8) + width/height (8)
    if (bin.slice(12, 16) !== 'IHDR') return null;
    const u32 = (i) => ((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) |
                        (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0;
    return { width: u32(16), height: u32(20) };
  } catch (e) {
    return null;
  }
}

// R50 (Astra, MAALT): maalingen laa uden for skaermbilledets budget - et billede der kom efter 29 s, fulgt af en
// maaling der hang i 1,5 s, naaede ikke serverens frist paa 30 s. Den faar nu kun det, der er tilbage (maxMs).
async function screenshotViewport(tabId, image, maxMs = 1500) {
  const frist = Math.min(1500, maxMs);
  if (!(frist > 0)) return undefined;
  try {
    let timer;
    const m = await Promise.race([
      cdpSend(tabId, 'Page.getLayoutMetrics', {}),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), frist); }),
    ]).finally(() => clearTimeout(timer));
    const css = m?.cssVisualViewport;
    if (!css?.clientWidth || !css?.clientHeight) return undefined;
    // R50 (Opus, MAALT i Chrome med en klassisk rullebjaelke): billedet rummer rullebjaelken, men
    // cssVisualViewport goer ikke, saa forholdet blev 2,033 i stedet for 2 og et klik ved hoejre kant
    // ramte op til 15 px skaevt. Forholdet tages fra Chromes to maal af SAMME flade (visualViewport i
    // enhedspixel og cssVisualViewport i CSS-pixel, begge uden rullebjaelke), og billedets CSS-stoerrelse
    // er billedets stoerrelse delt med forholdet.
    const png = pngSize(image);
    // #159 (finding 1, MAALT af en ekstern tester paa Windows, 1.35.0): under browser_emulate (phone, 390x844, taethed 3) giver Chrome
    // SAMME 390x844 for visualViewport og cssVisualViewport, saa forholdet blev 1 og et billede paa 1170x2532 blev meldt som
    // «1170x2532 CSS pixels, devicePixelRatio 1» - click_xy-omregningen var tre gange for stor. Et aktivt maal-tilsidesaettelse har sin
    // EGEN taethed (den vi selv satte, og husker): den er forholdet. Kun naar Chrome faktisk har den paa (applied !== false) - en
    // tilsidesaettelse, der er faldet af, giver et billede i sidens egen stoerrelse, og saa maales som foer.
    const emu = emulering.get(tabId);
    const emuDpr = emu && emu.width != null && emu.applied !== false && emu.device_scale_factor > 0 ? emu.device_scale_factor : 0;
    const dpr = emuDpr || (m?.visualViewport?.clientWidth ? m.visualViewport.clientWidth / css.clientWidth
      : (png ? png.width / css.clientWidth : 0));
    if (!dpr) return undefined;
    return {
      css_width: Math.round(png ? png.width / dpr : css.clientWidth),
      css_height: Math.round(png ? png.height / dpr : css.clientHeight),
      device_pixel_ratio: Math.round(dpr * 1000) / 1000,
      ...(png ? { image_width: png.width, image_height: png.height } : {}),
    };
  } catch (e) {
    return undefined;
  }
}

// En tast ned og op igen - og op igen UANSET hvad. MAALT 10/9 af Astra (anden runde): press_key fik
// keyUp-altid i foerste runde, men de tre hjaelpere der ogsaa sender taster gjorde ikke. Timede et
// keyDown ud efter at det VAR landet, forlod hjaelperen funktionen foer sit keyUp, og tasten sad fast
// for siden. Et fastsiddende Cmd goer det naeste tastetryk til en genvej.
async function tastParAttached(tabId, ned, op) {
  let fejl = null;
  try { await cdpSend(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', ...ned }); } catch (e) { fejl = e; }
  try { await cdpSend(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...op }); } catch (e) { fejl = fejl || e; }
  if (fejl) throw fejl;
}

// Select-all + Backspace. Assumes the debugger is already attached.
async function clearFieldAttached(tabId) {
  await markerAltAttached(tabId);
  await sletMarkeretAttached(tabId);
}
async function markerAltAttached(tabId) {
  // R125 (Opus, MAALT i Chrome paa macOS): cmd+a markerede ikke alt, og set_date's maskerede vej skrev datoen bag den
  // gamle ("16/10/202601/01/2000"). #68's laere: kun Chromes egen kommando markerer paa macOS.
  await tastParAttached(tabId, { key: 'a', code: 'KeyA', modifiers: SELECT_ALL_MODS, ...tastkodeFelter(65), commands: ['selectAll'] },
    { key: 'a', code: 'KeyA', ...tastkodeFelter(65) });
}
async function sletMarkeretAttached(tabId) {
  await tastParAttached(tabId, { key: 'Backspace', code: 'Backspace', ...tastkodeFelter(8) },
    { key: 'Backspace', code: 'Backspace', ...tastkodeFelter(8) });
}

// Clear only when the focused field has something in it. Backspace in an EMPTY
// multi-select search input deletes the previous chip (Ant Design Select/TreeSelect,
// react-select, MUI Autocomplete) - the same reason setCombobox never presses it on an
// empty field. Measured 2026-10-04 on Ant Design TreeSelect: fill removed the selected
// chip on every call. When the value cannot be read, clear as before.
async function clearFieldIfFilledAttached(tabId) {
  const current = await evalAttached(tabId, `
    (function() {
      const el = document.activeElement;
      return el && 'value' in el ? String(el.value) : null;
    })()
  `).catch(() => null);
  if (current === '') return false;
  await clearFieldAttached(tabId);
  return true;
}

/**
 * Tre-vejs dom paa hvad der FAKTISK staar i feltet. Delt af fill's to grene.
 *
 * FUNDET 13/9 af Astra: tekst-grenen fik den her dom om formiddagen, CSS-grenen ikke - og
 * CSS-grenen er den mest brugte. Én funktion, saa de ikke kan drive fra hinanden igen.
 */
// `actual` staar ved siden af `value` fordi serverens instruktion til agenten siger
// «browser_fill with differs: true … read actual» (mcp-server/index.js INSTRUCTIONS; navnene hed `faktisk`/`vaerdi` foer 1.30.0). FUNDET 19/9:
// kun reservestien satte det felt; den her - den almindelige - svarede `vaerdi` alene, saa
// raadet pegede paa noget der ikke fandtes. Samme vaerdi, to navne, saa ingen af de to
// kodestier kraever at agenten ved hvilken den ramte. Fjern ikke `vaerdi`: det er
// API-overflade nogen kan laese i dag.
function fyldSvar(laest, oensket, ekstra, rammeHoerte, tasterLanded, linjeskift) {
  if (laest === undefined || laest === null) {
    return { ok: true, ...ekstra, unknown: true,
      note: 'The text was sent, but the field could not be read afterwards, so it is unknown whether ' +
            'it landed. Read the field with browser_execute_script if it matters.' };
  }
  const ikkeLeveret = 'The field was empty after the write. Chrome acknowledged both the insertion and ' +
    'the keystrokes, but the field did not take them. The tab is probably in the background, where ' +
    'Chrome does not deliver keystrokes. Call browser_switch_tab and try again.';
  if (laest === '' && kunLinjeskift(oensket)) return kunLinjeskiftSvar(ekstra, linjeskift);
  if (laest === '' && String(oensket) !== '') {
    // R125: blev der skrevet tegn for tegn, afgoer leveringen raadet (tomtFeltSvar); ellers som foer.
    if (tasterLanded !== undefined) {
      return tomtFeltSvar(ekstra, tasterLanded, 'The field was empty after the write, and the tool saw no key arrive. ' +
        'The tab is probably in the background, where Chrome does not deliver keystrokes. Check the page before typing ' +
        'again (an editor can hide keys from the tool); if nothing happened there, call browser_switch_tab and try again.');
    }
    return { ok: false, ...ekstra, error: 'field-is-empty', value: laest, actual: laest, note: ikkeLeveret };
  }
  if (laest === String(oensket)) {
    // FUNDET 19/9 (issue #19): her stoppede vi. DOM-vaerdien var rigtig, saa vi svarede ja -
    // og en React-styret formular opfoerte sig bagefter som om feltet var tomt. Trackeren er
    // det eneste sted rammens egen opfattelse staar, og den modsiger DOM'en praecis naar
    // rammen ikke har hoert efter. Det er positivt bevis for at det IKKE landede, ikke uvished.
    if (rammeHoerte === false) {
      return { ok: true, ...ekstra, value: laest, actual: laest, framework_did_not_hear: true,
        note: 'The field SHOWS the right text, but the page\'s own state has not heard it: ' +
              'React\'s value tracker is still on the old value. The form will ' +
              'probably behave as if the field were empty, and the value may be discarded ' +
              'on submit. Click the field with browser_click and type with browser_press_key, ' +
              'or verify the result before moving on.' };
    }
    return { ok: true, ...ekstra, value: laest, actual: laest };
  }
  return { ok: true, ...ekstra, differs: true, value: laest, actual: laest,
    note: 'The field contains something other than what was typed. The page has probably formatted ' +
          'the value - or something was already there.' };
}

// Why a field cannot take typed text: 'readonly', 'disabled', or null. Checked BEFORE typing.
// Measured 2026-10-04 on a readonly multi-select search input (Ant Design TreeSelect without
// showSearch): fill typed, saw nothing land and blamed a background tab - the tab was in front,
// and switch_tab changed nothing. With no selector it checks the focused element.
function fieldBlockedExpression(selector) {
  const el = selector ? `document.querySelector(${JSON.stringify(selector)})` : 'document.activeElement';
  return `(function() {
    const el = ${el};
    if (!el || !('value' in el)) return null;
    if (el.disabled || (el.matches && el.matches(':disabled'))) return 'disabled';
    if (el.readOnly) return 'readonly';
    return null;
  })()`;
}

async function fieldBlocked(tabId, selector) {
  const r = await debuggerEval(tabId, fieldBlockedExpression(selector)).catch(() => null);
  return r === 'readonly' || r === 'disabled' ? r : null;
}

function fieldBlockedAnswer(blocked, method) {
  return { ok: false, method, error: 'field-is-' + blocked,
    note: `The field is ${blocked === 'readonly' ? 'read-only' : 'disabled'}, so it does not take typed text, ` +
          'and the text did not land. If it opens a list (select, combobox, multi-select), click it with ' +
          'browser_click and pick the option, or use browser_select_option / browser_set_combobox.' };
}

// Teksten i en contenteditable, som den staar paa skaermen: én linje pr. blok, <br> er et linjeskift, og en <br> sidst i sin
// blok er Chromes pladsholder for en tom linje. Mellemrum foelger feltets white-space, som i innerText. Selvstaendig, saa
// den kan sendes som tekst til siden (#70).
function redigerbarTekst(rod) {
  if (!rod) return null;
  const stil = (n) => getComputedStyle(n);
  const blok = (n) => n !== rod && n.nodeType === 1 && !/^(inline|contents|none)/.test(stil(n).display);
  // Kommer der noget efter <br>'en i dens egen blok? Ellers er den kun pladsholder.
  const pladsholder = (br) => {
    for (let n = br; n && n !== rod; n = n.parentNode) {
      for (let s = n.nextSibling; s; s = s.nextSibling) {
        if (s.nodeType === 1 && stil(s).display !== 'none') return false;
        if (s.nodeType === 3 && s.data !== '') return false;
      }
      if (blok(n.parentNode) || n.parentNode === rod) return true;
    }
    return true;
  };
  // R93 (Astra, maalt i model): et mellemrum mellem to <span> blev smidt vaek («helloworld»), og to mellemrum paa hver
  // side af en elementgraense blev ikke foldet sammen. Et sammenfoldeligt mellemrum (white-space normal, nowrap,
  // pre-line) er sit eget tegn i linjen, FOLD, og foldes som i CSS: en raekke bliver ét mellemrum, og intet i linjens
  // start eller slutning. pre-line beholder sine linjeskift; pre og pre-wrap beholder alt.
  // R94 (Astra, maalt i model): FOLD var tegnet U+0001, saa et U+0001 i sidens egen tekst blev til et mellemrum. Nu er
  // FOLD et objekt i en liste af tekststykker, saa intet i teksten kan forveksles med det.
  const FOLD = {};
  const linjer = [[]];
  const sidste = () => linjer[linjer.length - 1];
  let lukket = false;   // en blok er sluttet; det naeste indhold staar paa en ny linje
  const nyLinjeEfterBlok = () => { if (lukket) { linjer.push([]); lukket = false; } };
  const tom = (l) => l.every((x) => x === FOLD || x === '');
  const gaa = (n) => {
    for (const b of n.childNodes) {
      if (b.nodeType === 3) {
        const ws = stil(b.parentNode).whiteSpace;
        const folder = ws === 'normal' || ws === 'nowrap' || ws === 'pre-line';
        const t = b.data;
        if (!t) continue;
        let stykker;   // linjer af tekststykker
        if (folder) {
          const raa = ws === 'pre-line' ? t.replace(/[ \t]*\r?\n[ \t]*/g, '\n').split('\n') : [t];
          stykker = raa.map((l) => l.split(ws === 'pre-line' ? /([ \t]+)/ : /([\t\n\r ]+)/)
            .map((x) => (/^[\t\n\r ]+$/.test(x) ? FOLD : x)).filter((x) => x !== ''));
          if (lukket && stykker.every(tom)) continue;   // mellemrum efter en blok, foer noget andet
        } else {
          // R95 (Opus, maalt i Chrome): et tomt stykke ('' efter et afsluttende linjeskift) spaerrede for, at et sammenfoldeligt
          // mellemrum i starten af naeste linje blev fjernet («a\n b» mod innerText «a\nb»). R96 (Opus, maalt i Chrome og i
          // 4000 tilfaeldige traeer mod innerText): det FOERSTE stykke skal blive, ogsaa tomt - det holder et mellemrum lige foer
          // et bevaret linjeskift paa sin linje («x <pre>\ny» er «x \ny», ikke «x\ny»).
          stykker = t.split('\n').map((l, k) => (l || k === 0 ? [l] : []));
        }
        nyLinjeEfterBlok();
        // R95 (Astra, maalt i model): push(...stykker) gav «Maximum call stack size exceeded» ved 200.000 tegn.
        for (const x of stykker[0]) sidste().push(x);
        for (const l of stykker.slice(1)) linjer.push([...l]);
      } else if (b.nodeType === 1) {
        if (stil(b).display === 'none') continue;
        if (b.tagName === 'BR') {
          if (pladsholder(b)) continue;
          nyLinjeEfterBlok();
          linjer.push([]);
        } else if (blok(b)) {
          if (lukket) nyLinjeEfterBlok();
          else if (!tom(sidste())) linjer.push([]);
          else linjer[linjer.length - 1] = [];
          gaa(b);
          lukket = true;
        } else {
          gaa(b);
        }
      }
    }
  };
  gaa(rod);
  return linjer.map((l) => {
    const u = l.filter((x, k) => x !== FOLD || l[k - 1] !== FOLD);   // en raekke FOLD bliver én
    while (u[0] === FOLD) u.shift();
    while (u[u.length - 1] === FOLD) u.pop();
    return u.map((x) => (x === FOLD ? ' ' : x)).join('');
  }).join('\n');
}

// Can the target take typed text? With a selector it looks at that element, without one at the focused element (also inside
// shadow roots). null = cannot tell (a frame, a canvas, a custom element that may hide a closed shadow root): type as before.
// point: the text branch's click. A field that had focus before the click and is not what was clicked is someone else's.
const ER_TEKSTFELT = `const erFelt = (e) => { const n = String(e.localName || e.tagName || '').toLowerCase(); return !!e.isContentEditable || n === 'textarea' ||
      (n === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'hidden'].includes(String(e.type || 'text').toLowerCase())); };`;
// Before fill clicks at a point: what has focus now, and the text field the click is for (the one at the point, or the one its label belongs to).
// A label can belong to a field nobody sees, where an editor stands in its place: then the page decides where the focus goes, and that is no «moved on».
const fyldFoerKlik = (p) => `(() => { /* bmcpFoerKlik */ ${ER_TEKSTFELT}
    let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    window.__bmcpFoer = a; window.__bmcpSkrivMaal = null; window.__bmcpOensket = null;
    let t = document.elementFromPoint(${Number(p.x)}, ${Number(p.y)});
    while (t && t.shadowRoot) { const i = t.shadowRoot.elementFromPoint(${Number(p.x)}, ${Number(p.y)}); if (!i || i === t) break; t = i; }
    const l = t && t.closest && t.closest('label'), f = (l && l.control) || t;
    const r = f && erFelt(f) ? f.getClientRects()[0] : null;
    if (r && r.width > 1 && r.height > 1) window.__bmcpOensket = f;
  })()`;
function feltArtUdtryk(selector, point) {
  return `(() => { /* bmcpFeltArt */ ${ER_TEKSTFELT}
    const sel = ${JSON.stringify(selector || null)};
    const punkt = ${JSON.stringify(point || null)};
    let a = sel ? document.querySelector(sel) : document.activeElement;
    while (!sel && a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    if (!a) return null;
    if (punkt) window.__bmcpSkrivMaal = a;
    const n = String(a.localName || a.tagName || '').toLowerCase();
    const type = n === 'input' ? String(a.type || 'text').toLowerCase() : null;
    // Clicked o, and the page sent the focus on to a: another field, or a dialog, a frame or a list that would take the keys.
    const o = punkt ? window.__bmcpOensket : null, videre = !!(o && o.isConnected && o !== a && !o.contains(a) && !a.contains(o));
    if (erFelt(a)) {
      if (punkt && window.__bmcpFoer === a) {
        let t = document.elementFromPoint(punkt.x, punkt.y);
        while (t && t.shadowRoot && t.shadowRoot.elementFromPoint(punkt.x, punkt.y) && t.shadowRoot.elementFromPoint(punkt.x, punkt.y) !== t) t = t.shadowRoot.elementFromPoint(punkt.x, punkt.y);
        if (t && t !== a && !a.contains(t) && !t.contains(a) && !(t.closest && t.closest('label') && t.closest('label').control === a)) {
          return { writable: false, what: 'not what got focus: another field kept it' };
        }
      }
      return videre ? { flyttet: true } : { writable: true, type };
    }
    if (videre) return { flyttet: true };
    if (n === 'input') return { writable: false, what: '<input type="' + type + '">' };
    if (n === 'select' || n === 'button') return { writable: false, what: 'a <' + n + '>' };
    // With a selector anything else may be a wrapper that hands focus on: judged after focusing.
    if (sel || ['iframe', 'frame', 'canvas', 'object', 'embed'].includes(n) || n.includes('-')) return null;
    if (n === 'body' || n === 'html') return { writable: false, what: 'not a field (nothing took focus)' };
    // Anything else that took focus may listen for keys itself (a spreadsheet cell): type, and answer that it is unproven.
    return n === 'a' ? { writable: false, what: 'a <a>' } : null;
  })()`;
}

// The reason not to type, or null.
function skrivAfslag(art, value) {
  if (art && art.writable === false) return { notField: art.what };
  if (art && art.type === 'number' && !/^\s*([-+]?(\d+([.,]\d*)?|[.,]\d+)(e[-+]?\d+)?)?\s*$/i.test(String(value))) return { notNumber: true };
  return null;
}

function skrivAfslagSvar(afslag, method, klikket) {
  if (afslag.notNumber) {
    return { ok: false, method, error: 'not-a-number',
      note: 'The field is <input type="number"> and the value is not a number, so nothing was typed. Send digits, with "." for decimals.' };
  }
  return { ok: false, method, error: 'not-a-text-field', target: afslag.notField,
    note: `The target is ${afslag.notField}, so no text was typed.` +
      (klikket ? ' The click on it was sent, so check the page. If it opens a field, call browser_fill on that field (or try ' +
        'browser_switch_tab if the tab is in the background).' : '') +
      ' Use browser_select_option for a <select>, browser_click for a button or checkbox.' };
}

// The page moved focus away from the field that was asked for. `trin` = how far fill had come.
function fokusFlyttetSvar(trin) {
  return { ok: false, method: 'debugger', error: 'focus-moved', note: {
    start: 'The page moved focus to another element as soon as this field got it, so nothing was emptied or typed. An open dialog often does that: finish or ' +
      'close it first. If the page opened a field of its own for the text, take a browser_snapshot and fill that one.',
    toemning: 'The page moved focus to another field while this one was being emptied, so nothing was typed. The field you asked for may be ' +
      'empty now, and the other one was not touched. Read the page before trying again.',
    skrivning: 'The page moved focus to another element just before the text was typed. The field you asked for is empty, and the text may have gone ' +
      'into the other one. Read the page before trying again.',
  }[trin] };
}

// The focused element (a), the field fill clicked (m), and whether the page has moved focus from one to the other. m has a name of its own:
// window.__bmcpMaal belongs to the click guard (armerMaalVagt), which refuses to click when it is empty.
const FYLD_FOKUS = `let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
      const m = window.__bmcpSkrivMaal, flyttet = !!(m && m.isConnected && a !== m);`;
// Empties the focused field, so that fill replaces in the text-selector branch too. false = the page moved focus to another field, which is left alone.
// A dialog that the page opens meanwhile holds every answer back: it is thrown at once (`boks`), and nothing more is sent.
async function rydFokusFelt(tabId) {
  await debuggerAttach(tabId);
  const laes = async (udtryk) => {
    const svar = evalAttached(tabId, udtryk).catch(() => null), boks = await ellerDialog(tabId, svar);
    if (boks) throw Object.assign(new Error('The page opened a dialog while the field was being emptied'), { boks });
    return svar;
  };
  try {
    const slags = await laes(`(() => { /* bmcpRyd */ ${FYLD_FOKUS}
      if (flyttet || !a) return null;
      if (a.contentEditable === 'true' || a.contentEditable === 'plaintext-only') {
        document.execCommand('selectAll', false, null); document.execCommand('delete', false, null); return null;
      }
      return 'value' in a && a.value !== '' && !a.readOnly && !a.disabled ? 'filled' : null;
    })()`);
    if (slags === 'filled') await clearFieldAttached(tabId);
    if (slags === 'filled') await laes(`(() => { /* bmcpRyd */ ${FYLD_FOKUS}
      if (flyttet || !a || !a.value || a.readOnly || a.disabled || (a.matches && a.matches(':disabled'))) return false;
      const proto = a.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(a, ''); else a.value = '';
      a.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`);
    return await laes(`(() => { ${FYLD_FOKUS} return !flyttet; })()`) !== false;
  } finally {
    await debuggerDetach(tabId);
  }
}

// fill with a CSS selector: true = the page has moved focus from that field (m) to another element, which would take the keys and lose its own
// text. m itself, something inside it (a web component, a label's own field) and what surrounds it (body, an editor around a paragraph) are not «another».
const FOKUS_ANDETSTEDS = `const a = document.activeElement, andet = !!(m && a && a !== m && !(m.contains && m.contains(a)) && !(a.contains && a.contains(m)));`;
const fokusAndetsteds = (tabId, selector) => evalAttached(tabId, `(() => { /* bmcpFokusAndetsteds */
    const m = document.querySelector(${JSON.stringify(selector)}); ${FOKUS_ANDETSTEDS} return andet; })()`).then((x) => x === true, () => false);

// Measured in Chrome 25/12: in a tab or window without focus, el.focus() fires no focus event. The page got it with the first key instead, so a page
// that moves focus on (a dialog) did it in the middle of Cmd+A, and another field was emptied. With focus emulated the page acts before anything is
// touched. A key's time limit: a page whose focus handler opens an alert() holds the answer back, and fill must still answer in time.
const fokusEmulering = (tabId, enabled) => cdpMedFrist(tabId, 'Emulation.setFocusEmulationEnabled', { enabled }, null, CDP_FRIST_INPUT_MS);

// A page may open a dialog (an alert in a focus handler), and then nothing it was asked is answered until the dialog is. Resolves with that dialog as
// soon as it stands, else with null when the promise has settled (its own error is thrown).
async function ellerDialog(tabId, loefte) {
  let faerdig = false;
  const ro = loefte.then(() => { faerdig = true; }, () => { faerdig = true; });
  for (;;) {
    const boks = staaendeBoks(tabId);
    if (boks) return boks;
    if (faerdig) { await loefte; return null; }
    let ur;
    await Promise.race([ro, new Promise((r) => { ur = setTimeout(r, 40); })]);
    clearTimeout(ur);
  }
}
// sendt = the text may have been on its way when the dialog opened.
function fyldDialogSvar(tabId, boks, sendt) {
  return { ok: false, method: 'debugger', error: 'dialog-open', sent: sendt, ...(sendt ? { maybe_landed: true } : {}), tab_id: tabId, ...dialogFelter(boks),
    note: (sendt ? 'The page opened a dialog while the field was being filled, so it is not known whether the text landed. '
      : 'The page opened a dialog as soon as the field got focus, so no text was typed. ') + DIALOG_AABEN_RAAD +
      (sendt ? ' Then read the field before you fill it again.' : ' Then fill the field again.') };
}

async function debuggerFill(tabId, selector, value) {
  // Check if element is contenteditable (rich text editors: LinkedIn, Slack)
  const afslag = skrivAfslag(await debuggerEval(tabId, feltArtUdtryk(selector)).catch(() => null), value);
  if (afslag) return { value: null, afslag };
  const isContentEditable = await debuggerEval(tabId, `
    (function() {
      const el = document.querySelector(${JSON.stringify(selector)});
      return el?.isContentEditable || el?.getAttribute('contenteditable') === 'true';
    })()
  `);

  if (isContentEditable) {
    // Rich text editors (Quill, ProseMirror, Slate, Draft.js) maintain internal
    // state. Key events get ignored. execCommand('insertText') fires proper
    // InputEvent that these editors handle correctly.
    const skrivning = debuggerEval(tabId, `
      (function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.focus();
        { const m = el; ${FOKUS_ANDETSTEDS} if (andet) return 'moved'; }
        // Select all existing content and delete it
        document.execCommand('selectAll', false, null);
        document.execCommand('delete', false, null);
        // Insert new text — fires InputEvent with inputType='insertText'
        document.execCommand('insertText', false, ${JSON.stringify(value)});
      })()
    `);
    const boks = await ellerDialog(tabId, skrivning);
    if (boks) return { value: null, dialog: boks, sendt: true };   // the script goes on when the dialog is answered
    if (await skrivning === 'moved') return { value: null, fokusFlyttet: 'start' };
    // Samme form som den anden returvej, ellers faar kalderen to forskellige slags svar.
    // rammeHoerte er null her med vilje: en contenteditable (LinkedIn, Slack) har ingen
    // _valueTracker, saa teksten i elementet ER hele sandheden.
    // #70 (arasmileska; MAALT 13/10 i headless Chrome): textContent mister linjeskiftene, saa «line1\nline2» blev laest
    // som «line1line2» og meldt differs, netop naar teksten var landet. innerText er heller ikke svaret: Chrome skriver
    // «a\n\nb» som a<div><br></div><div>b</div>, og innerText giver «a\n\n\nb». Teksten laeses derfor som linjer: en blok
    // (div, p, li ...) begynder en ny linje, en <br> er et linjeskift, og en <br> sidst i sin blok er kun pladsholder.
    const ceTekst = await debuggerEval(tabId, `(${redigerbarTekst.toString()})(document.querySelector(${JSON.stringify(selector)}))`)
      .catch(() => null);
    return { value: ceTekst, rammeHoerte: null };
  }

  // R50 (Opus, MAALT i Chrome): Ant Design 5 saetter readOnly paa sine soegefelter, indtil de faar fokus, og
  // anti-autofill-felter goer det samme - i en baggrundsfane forbliver de readonly efter el.focus(). En
  // kontrol FOER fokus afviste dem med «read-only». Kun disabled afvises nu foerst; readonly navngives
  // foerst, naar teksten ikke landede.
  if (await fieldBlocked(tabId, selector) === 'disabled') return { value: null, blocked: 'disabled' };

  // Standard input/textarea — focus, clear, fill
  const fokusBoks = await ellerDialog(tabId, debuggerFocus(tabId, selector));
  if (fokusBoks) return { value: null, dialog: fokusBoks };
  await debuggerAttach(tabId);
  try {
    const emuBoks = await ellerDialog(tabId, fokusEmulering(tabId, true).catch((e) => { if (erCdpFrist(e)) throw e; }));
    if (emuBoks) return { value: null, dialog: emuBoks };
    if (await fokusAndetsteds(tabId, selector)) return { value: null, fokusFlyttet: 'start' };
    const efterFokus = skrivAfslag(await evalAttached(tabId, feltArtUdtryk(null)).catch(() => null), value);
    if (efterFokus) return { value: null, afslag: efterFokus };
    await clearFieldIfFilledAttached(tabId);
    if (await fokusAndetsteds(tabId, selector)) return { value: null, fokusFlyttet: 'toemning' };

    // ── Blev feltet FAKTISK tomt? (MAALT 8/9) ────────────────────────────────
    //
    // `clearFieldAttached` sender Cmd/Ctrl+A og Backspace som aegte tastetryk. Paa et
    // React-styret felt tommer det ikke: maalt paa forbrugeragenten.dk/penge-tilbage gav
    // to fill-kald efter hinanden vaerdien "test@example.dkanden@example.dk" — begge kald
    // svarede ok:true. Vaerktoejet meldte succes og gjorde noget andet end det lovede.
    //
    // Et fill paa et TOMT felt var rent i samme maaling, saa fejlen sidder alene her.
    // Derfor: laes tilbage, og ryd med den vej der virker paa styrede felter hvis
    // tastetrykkene ikke slog igennem. Vi gaetter ikke paa hvorfor — vi tjekker.
    const restVaerdi = await evalAttached(tabId, `
      (function() {
        const el = document.activeElement;
        return el && 'value' in el ? el.value : '';
      })()
    `);
    if (restVaerdi) {
      await evalAttached(tabId, `
        (function() {
          const el = document.activeElement;
          // R50: et readonly- eller disabled-felt ryddes ikke med setteren - 875b160 slettede saadan en vaerdi.
          if (!el || !('value' in el) || el.readOnly || el.disabled || (el.matches && el.matches(':disabled'))) return false;
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ''); else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()
      `);
    }

    // Fast path: one trusted InputEvent instead of N key events. This is the same
    // primitive set_combobox and set_date already rely on, it avoids per-key `code`
    // mapping entirely, and it turns a 40-character value from ~3 seconds of
    // keystrokes into a single call — which also shrinks the window in which the
    // debugger can detach mid-fill.
    // R127 (Astra): ogsaa her gaelder linjeskiftreglen (linjeFelt) - et "\n" indsat i et enkeltlinje-input sender formularen.
    let indsaet = String(value);
    const linjeskift = { somTekst: 0, somMellemrum: 0, udeladt: 0 };
    if (/[\r\n]/.test(indsaet)) {
      indsaet = indsaet.replace(/\r\n?/g, '\n');
      const antal = (indsaet.match(/\n/g) || []).length;
      // R130: i et felt uden linjeskift bliver hvert til ét mellemrum (ikke udeladt: ordene limes ellers sammen).
      // R138: mellemrum kun i et tekst-input; ellers udelades de (samme regel som tegn for tegn).
      const felt = await linjeFelt(tabId);
      if (felt === 'tekst') linjeskift.somTekst = antal;
      else if (felt === 'linje') { indsaet = indsaet.replace(/\n/g, ' '); linjeskift.somMellemrum = antal; }
      else { indsaet = indsaet.replace(/\n/g, ''); linjeskift.udeladt = antal; }
    }
    if (restVaerdi && await fokusAndetsteds(tabId, selector)) return { value: null, fokusFlyttet: 'toemning' };   // the setter's own events
    if (indsaet) await cdpSend(tabId, 'Input.insertText', { text: indsaet });

    // Verify something actually landed. Masked inputs, maxlength enforcement and
    // autocompletes that filter per keydown can swallow an inserted string, and
    // until now that failed silently: the caller got "ok" and the field stayed
    // empty. Only an EMPTY field triggers the fallback — a field that transformed
    // the text (phone/date masks reformatting it) did accept the input, and
    // retyping it per character would produce the same transform for no gain.
    // FUNDET 19/9 (issue #19): vi laeste DOM'ens vaerdi og svarede ja. Det er vores egen
    // fejlklasse ét niveau op - feltet VISER den rigtige tekst, mens React's state aldrig
    // hoerte det, og appen opfoerer sig som om feltet er tomt. Kvitteringen kom fra DOM'en,
    // ikke fra rammen.
    //
    // Der findes et mekanisk svar. React haenger en `_valueTracker` paa elementet og
    // opdaterer den NAAR den selv har behandlet aendringen. Stemmer trackeren med feltets
    // vaerdi, har rammen hoert det. Stemmer den ikke, har den beviseligt ikke. Ingen tracker
    // = ikke et rammestyret felt, og saa er DOM-vaerdien hele sandheden.
    // Det er en egenskab, ikke et navn: et omdoebt bibliotek kan ikke skjule at trackeren
    // og vaerdien er ude af trit.
    let laesning = await evalAttached(tabId, `
      (function() {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const v = ('value' in el) ? el.value : el.textContent;
        let ramme = null;
        try {
          const t = el._valueTracker;
          if (t && typeof t.getValue === 'function') ramme = (String(t.getValue()) === String(v));
        } catch (e) { ramme = null; }
        return { v: v, ramme: ramme };
      })()
    `);
    let landed = laesning && typeof laesning === 'object' ? laesning.v : laesning;
    let rammeHoerte = laesning && typeof laesning === 'object' ? laesning.ramme : null;
    let tasterLanded;   // R125: kun sat, naar der blev skrevet tegn for tegn (se skrivTegnMedBevis)
    if (landed !== String(value)) {
      const nu = await evalAttached(tabId, fieldBlockedExpression(null)).catch(() => null);
      if (nu === 'readonly' || nu === 'disabled') return { value: null, blocked: nu };
    }
    if (!landed) {
      if (await fokusAndetsteds(tabId, selector)) return { value: landed, fokusFlyttet: 'skrivning' };
      await clearFieldIfFilledAttached(tabId);
      const skrevet = await skrivTegnMedBevis(tabId, value);
      tasterLanded = skrevet.landed;
      // MAALT i Chrome (R130): hurtigvejens tal blev lagt til ("4 mellemrum" for 2 linjeskift); feltet holder nu kun
      // reservens skrivning, saa det er dens tal der gaelder.
      linjeskift.somTekst = skrevet.linjeskift.somTekst;
      linjeskift.somMellemrum = skrevet.linjeskift.somMellemrum;
      linjeskift.udeladt = skrevet.linjeskift.udeladt;
      // FUNDET 13/9 af Astra: her stoppede vi. `typeCharsAttached` sender
      // Input.dispatchKeyEvent-par - praecis den kommando der blev maalt i at lyve samme dag.
      // Leveres tasterne heller ikke, kastes intet, og kalderen fik ok:true paa et tomt felt.
      laesning = await evalAttached(tabId, `
        (function() {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return null;
          const v = ('value' in el) ? el.value : el.textContent;
          let ramme = null;
          try {
            const t = el._valueTracker;
            if (t && typeof t.getValue === 'function') ramme = (String(t.getValue()) === String(v));
          } catch (e) { ramme = null; }
          return { v: v, ramme: ramme };
        })()
      `).catch(() => null);
      landed = laesning && typeof laesning === 'object' ? laesning.v : laesning;
      rammeHoerte = laesning && typeof laesning === 'object' ? laesning.ramme : null;
    }
    return { value: landed, rammeHoerte: rammeHoerte, tasterLanded, linjeskift };
  } finally {
    await fokusEmulering(tabId, false).catch(() => {});
    await debuggerDetach(tabId);
  }
}

async function debuggerEval(tabId, expression) {
  await debuggerAttach(tabId);
  try {
    const result = await cdpSend(tabId, 'Runtime.evaluate', {
      expression,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'Script execution failed');
    }
    return result.result?.value;
  } finally {
    await debuggerDetach(tabId);
  }
}

// Synthetic click via chrome.scripting — fallback when debugger detaches on
// anti-automation sites (Apple ASC, etc.). Loses isTrusted=true but works for
// the ~95% of sites that don't check it. Handles text= and :text() selectors.
/**
 * Hvad staar der FAKTISK paa filfeltet bagefter?
 *
 * MAALT 13/9: `DOM.setFileInputFiles` kvitterer praecis som `Input.dispatchKeyEvent` gjorde -
 * uden at love at filen kom paa. En sti der ikke findes, et `accept`-filter der afviser
 * filtypen, eller sidens egen change-lytter der rydder feltet, giver alle en tom FileList,
 * og baade upload_file og drop_file svarede ok:true paa den.
 *
 * Svarer null naar feltet ikke kan laeses. Det er UVIST, ikke nej.
 */
async function laesVedhaeftedeFiler(tabId, selector) {
  try {
    const [r] = await indsproejt({
      target: { tabId },
      func: (sel) => {
        const el = document.querySelector(sel);
        if (!el || !el.files) return null;
        return { antal: el.files.length, navne: [...el.files].map((f) => f.name) };
      },
      args: [selector],
    });
    return r?.result ?? null;
  } catch { return null; }
}

// 1.30.2 skive 6 (maalt i Chromium-kilden 8/10): DOM.setFileInputFiles svarer «Not allowed», naar udvidelsen
// ikke har «Allow access to file URLs» (content/browser/devtools/protocol/dom_handler.cc; for chrome.debugger er
// MayReadLocalFiles() = util::AllowFileAccess). Butiksinstallationer har kontakten slaaet fra som standard. Fejlen
// skal sige det, i stedet for at gentage Chromes to ord, saa agenten ikke proever igen og igen.
// R45 (Opus): kortet hedder «Agent360 Browser MCP» - browsermcp.io's udvidelse hedder «Browser MCP» og kan vaere installeret
// samtidig. Og kontakten lader udvidelsen aabne enhver lokal fil som side, saa noten siger prisen, hvis brugeren skal hoere om den.
// 1.37 (row 2.4): a wall's answer names the tab it was on ({ tab_id, url }), so the server can say which tab the desktop tool takes
// over. A lookup that fails or is slow gives {}: the answer is then as before and never fails because of it.
async function faneFelter(tabId, fristMs = 300) {
  if (!Number.isInteger(tabId) || tabId < 0) return {};
  let timer = null;
  try {
    const tab = await Promise.race([
      chrome.tabs.get(tabId),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), fristMs); }),
    ]);
    if (!tab || typeof tab.url !== 'string' || !tab.url) return {};
    return { tab_id: tabId, url: tab.url };
  } catch { return {}; } finally { clearTimeout(timer); }
}

async function filAdgangsSvar(besked) {
  if (!/Not allowed/i.test(String(besked || ''))) return null;
  let tilladt = null;
  try { tilladt = await chrome.extension.isAllowedFileSchemeAccess(); } catch {}
  if (tilladt === true) return null;
  return {
    error: 'file-access-off',
    detail: String(besked),
    file_access: tilladt,
    note: (tilladt === false ? 'Chrome refused to hand the file to the page because ' : 'Chrome refused to hand the file to the page; this usually means ') +
          `"Allow access to file URLs" is off for the Agent360 Browser MCP extension (chrome://extensions/?id=${chrome.runtime?.id}). ` +
          'It is off by default for Chrome Web Store installs, and browser_upload_file and browser_drop_file both hand files over this way. ' +
          'Ask the user to attach the file. If you tell them about the setting, also tell them that it lets this extension, and so you, ' +
          'open and read any local file as a page, and that changing it reloads the extension; whether to turn it on is their call.',
  };
}

// #67 (37 af 37 uploads paa sider, der rydder feltet): siden laeste filen i sin change-lytter og ryddede feltet
// (input.value = ''), og saa var svaret file-not-attached - en agent, der troede paa det, vedhaeftede igen og sendte to
// gange. En lytter i fangstfasen, sat FOER filen afleveres, ser feltet i det oejeblik siden faar det: paa window for et
// felt i dokumentet (window kommer foer alle sidens egne lyttere), paa feltet selv for et felt uden for dokumentet.
// Svaret er { antal, navne } eller null (ingen change). Selvstaendig, saa den kan koere i siden.
function armerFilSkiftISiden(el, noegle) {
  if (!el) return false;
  const lager = window.__bmcpFilSkift || (window.__bmcpFilSkift = {});
  const fang = (e) => {
    if (e.target !== el || lager[noegle]) return;
    lager[noegle] = { antal: el.files ? el.files.length : 0, navne: el.files ? [...el.files].map((f) => f.name) : [] };
  };
  const vaerter = el.isConnected ? [window, el] : [el];
  for (const v of vaerter) v.addEventListener('change', fang, true);
  lager[noegle + ':off'] = () => { for (const v of vaerter) v.removeEventListener('change', fang, true); };
  return true;
}
function laesFilSkiftISiden(noegle) {
  const lager = window.__bmcpFilSkift || {};
  try { if (lager[noegle + ':off']) lager[noegle + ':off'](); } catch (e) {}
  const svar = lager[noegle] || null;
  delete lager[noegle]; delete lager[noegle + ':off'];
  return svar ? JSON.stringify(svar) : null;
}

/** Tre-vejs dom paa en vedhaeftning, delt af upload_file og drop_file. `skift` er hvad feltet bar, da siden fik change. */
function fildSvar(vedhaeftet, oenskede, ekstra, skift) {
  // R93 (Astra, maalt i model): «modtaget» var mere end der var set. En side, der AFVISER filen (forkert type) og rydder
  // feltet, ser ens ud. Svaret siger nu kun det maalte: filen sad i feltet, da siden fik change, og feltet er tomt nu -
  // og at siden selv viser, om den beholdt filen. Antallet sammenlignes stadig.
  if (vedhaeftet && vedhaeftet.antal === 0 && skift && skift.antal > 0) {
    const svar = { ok: true, ...ekstra, seen_in_field: skift.navne, cleared_by_page: true,
      note: 'The file was in the field when the page\'s change handler ran, and the page has since emptied the field. ' +
            'X and Facebook do that after reading the file; a page that rejects a file can do the same. Check the page - ' +
            'an attachment preview, or an error - before attaching the file again.' };
    if (skift.antal !== oenskede.length) {
      svar.differs = true;
      svar.note += ` The field held ${skift.antal} of ${oenskede.length} files at that moment.`;
    }
    return svar;
  }
  if (!vedhaeftet) {
    return { ok: true, ...ekstra, unknown: true,
      note: 'The file was sent to the field, but the field could not be read afterwards, so it is unknown ' +
            'whether it is attached. Check the page before sending again.' };
  }
  if (vedhaeftet.antal === 0) {
    // R93 (Astra): et tomt felt uden et set change er ikke et bevis paa, at siden aldrig fik filen - en lytter, siden
    // satte foer vores, kan have laest og ryddet feltet foerst. Noten siger det, i stedet for «The file is NOT uploaded».
    return { ok: false, ...ekstra, error: 'file-not-attached',
      note: 'Chrome acknowledged the file, but the field is empty, and the tool did not see the file in it. The path may not ' +
            'exist, or the field\'s `accept` rejects the file type. A page can also read the file and clear the field ' +
            'before the tool looks, so check the page before attaching again.' };
  }
  const svar = { ok: true, ...ekstra, attached: vedhaeftet.navne };
  if (vedhaeftet.antal !== oenskede.length) {
    svar.differs = true;
    svar.note = `The field took ${vedhaeftet.antal} of ${oenskede.length} files. An \`accept\` filter or ` +
                'a field without `multiple` discards the rest.';
  }
  return svar;
}

// ── Maalets identitet helt ind i haendelsen (R64, R65) ─────────────────────
// R64 (Astra, maalt i model): et overlay der kom frem MELLEM opslaget og afsendelsen, fik haendelserne, og svaret var
// ok:true - click genfandt sit maal ud fra koordinaten, og double_click, right_click og hover talte haendelser i hele fanen.
// Nu foelger maalet med ind i siden, beslaegtet med Playwrights hit-target-tjek: en lytter i fangstfasen paa window doemmer
// HVER haendelse i vores punkt (eller med maalet i stien) paa den knude, der fik den, efter samme regel som foer afsendelsen
// (maalet, dets egen ramme eller label). Er knuden en anden, stoppes den og resten (preventDefault +
// stopImmediatePropagation), og svaret bliver covered.
// R65 (Astra, maalt i model): R64 afgjorde kun ved den FOERSTE haendelse og talte resten - et overlay efter pointerdown
// fik dblclick og contextmenu med ok:true, og et link, der dukkede op i en label, fik klikket. Og en haendelse talte som
// bevis, saa snart den passerede window, selv om en lytter senere i stien stoppede den. Nu doemmes hver haendelse, og kun
// en haendelse, der NAAR knuden (en lytter paa selve knuden, sat paa under afsendelsen), taeller som bevis. Vagten fjernes
// paa hver udgang og udloeber selv i siden, saa en fejl undervejs aldrig efterlader den over brugerens egne klik.
// Haendelser andre steder (en rigtig mus) hverken doemmes eller taeller.
// R66 (Astra, maalt i model): (1) lytteren paa knuden talte en SENERE, syntetisk haendelse af samme type, som siden sendte,
// efter at vores var stoppet undervejs - beviset binder nu til selve haendelsesobjektet; (2) et klik paa en felts label
// talte som feltets, ogsaa naar labelen annullerede aktiveringen - bevis er nu kun en haendelse paa maalet, inde i det,
// eller paa en forfader, der ikke er en label (feltets eget aktiveringsklik er beviset); (3) «vores» er kun haendelser i
// punktet (et klik ogsaa med maalet i stien - labelens aktiveringsklik), og efter en blokering stoppes kun haendelser i
// punktet, ikke en rigtig mus andre steder paa maalet. En rigtig mus i samme punkt samtidig kan ikke skelnes fra vores.
// R67 (Astra, maalt i model): «et klik med maalet i stien» tog ogsaa et brugerklik et andet sted paa maalet som bevis. Et
// klik uden for punktet taeller nu kun, naar det er labelens simulerede aktiveringsklik (uden koordinater).
// R68 (Astra, maalt i model): og kun naar maalet har en label, og vores klik i punktet gik til den - et uvedkommende klik
// ved (0,0) beviste ellers vaerktoejets klik.
// R69 (Astra, maalt i model): et labelklik, siden annullerede, efterfulgt af et uvedkommende klik ved (0,0) under
// efterkontrollen, gav landed:true. Labelens aktivering sker i samme opgave som labelklikket (HTML-standarden), saa
// markeringen er selve haendelsen, og den gaelder kun til naeste opgave, kun hvis den ikke blev annulleret, og kun een gang.
// R67 (Opus, maalt i Chrome): en deaktiveret raekke i en liste med EN onclick fik sit «bevis» paa listen - klikket naaede aldrig
// raekken. En forfader er nu kun bevis, naar den er maalets semantiske ramme (knap, link, rolle), ikke en lyttende beholder.
const VAGT_KLIK = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'];
const VAGT_HOVER = ['pointerover', 'pointerenter', 'pointermove', 'mouseover', 'mouseenter', 'mousemove'];

async function armerMaalVagt(tabId, x, y, typer, levetid = 10000, inderOk = false) {
  let r;
  try {
    r = await cdpSend(tabId, 'Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const tjek = window.__bmcpMaalTjek, maal = window.__bmcpMaal, typer = ${JSON.stringify(typer)}, inderOk = ${!!inderOk};
      try { delete window.__bmcpMaalTjek; } catch (e) {}
      const gl = window.__bmcpVagt;
      if (gl && gl.ryd) gl.ryd();
      window.__bmcpVagt = null;
      if (typeof tjek !== 'function' || !maal) return { ingen: true };
      if (!maal.isConnected) return { vaek: true };
      const nu = tjek(${x}, ${y});
      if (nu && !(inderOk && nu.inside)) return { daekket: nu };
      const inde = (n, m) => { for (let i = 0; n && i < 1000; i++) { if (n === m) return true; n = n.assignedSlot || n.parentNode || n.host; } return false; };
      // R75 (Opus, maalt i Chrome): en label med et felt som maal gav landed:true, naar labelens klik kom frem - ogsaa naar en
      // lytter (Reacts onClick, addEventListener) annullerede det, og feltet aldrig blev aktiveret. For et saadant maal er beviset
      // derfor feltets eget aktiveringsklik (eller et klik direkte paa feltet); uden det er svaret uvist, ikke ja.
      const felt = maal.tagName === 'LABEL' && maal.control ? maal.control : null;
      const v = { typer, maal, blokeret: null, delvis: false, sendt: 0, naaet: {}, vaek: false, paa: [], labelKlik: false,
        felt, kunAktivering: !!felt && typer.includes('click'), feltKlik: null,
        synligVedArm: document.visibilityState === 'visible' };
      // R79 (Opus, maalt i Chrome): feltets egen rolle-boks om feltet talte som bevis, naar maalet var feltet, selv om feltet intet
      // fik (CB:false, landed:true). For et felt som maal er kun et klik, der naar feltet selv, et bevis.
      // R80 (Astra, maalt i model): reglen gjaldt kun input/select/textarea, saa et form-associeret custom-felt og en button (begge
      // kan have en label) i en rolle-boks, der selv tog klikket, gav landed:true uden at feltet fik noget.
      // R81 (Astra, maalt i model): custom-feltet blev kendt paa klassens formAssociated - en egenskab, siden kan aendre eller faa til
      // at kaste, mens den native status (gemt ved define) er uaendret; saa gav en boks' klik igen landed:true. Enhver selvstaendig
      // custom element (navn med bindestreg - det har alle form-associerede felter) er derfor omfattet: kun en haendelse, der naar
      // den selv, er bevis. Prisen: et custom-ikon, hvis klik kun naar knappen om det, svarer maybe_landed, ikke ja.
      v.maalFelt = !!maal.matches && (maal.matches('input,select,textarea,button') || String(maal.tagName || '').includes('-'));
      // R79 (Opus, maalt i Chrome): med en tekst i en label som maal blev labelens aktiveringsklik til dens felt stoppet som «noget,
      // der kom foran» - musen afkrydser dér. Labelen om maalet, hvis felt ligger uden for maalet, huskes.
      for (let n = maal, i = 0; n && i < 1000; n = n.assignedSlot || n.parentNode || n.host, i++) {
        if (n.tagName === 'LABEL') { if (n !== maal && n.control && !inde(n.control, maal)) v.tekstLabel = n; break; }
      }
      v.fn = (ev) => {
        if (!ev.isTrusted) return;
        const vej = ev.composedPath ? ev.composedPath() : [];
        const vedPunkt = Math.abs(ev.clientX - ${x}) <= 1 && Math.abs(ev.clientY - ${y}) <= 1;
        const aktivering = ev.type === 'click' && vej.includes(maal) && ev.clientX === 0 && ev.clientY === 0 && !!v.labelKlik && !v.labelKlik.defaultPrevented;
        if (aktivering) v.labelKlik = null;
        // Chrome sender aktiveringsklikket med eller uden museens koordinater (maalt R68); begge taeller.
        // (Et annulleret labelklik giver ingen aktivering - HTML - saa der skal ikke tjekkes for det her.)
        const feltAktivering = v.kunAktivering && ev.type === 'click' && ev !== v.feltKlik && vej.includes(v.felt) && !!v.feltKlik;
        if (feltAktivering) v.feltKlik = null;
        if (ev.type === 'click' && v.tekstLabel && v.tekstLabelKlik && ev !== v.tekstLabelKlik && !v.tekstLabelKlik.defaultPrevented &&
          vej.includes(v.tekstLabel.control)) { v.tekstLabelKlik = null; return; }
        const vores = vedPunkt || aktivering || feltAktivering;
        if (!vores) return;
        if (v.blokeret) { if (vedPunkt) { ev.preventDefault(); ev.stopImmediatePropagation(); } return; }
        if (!maal.isConnected) { v.vaek = true; return; }
        // R76 (Astra, maalt i model): aktiveringen blev talt ved window - en lytter, der stoppede den, foer den naaede feltet,
        // gav landed:true med boksen tom. Den taelles nu paa knuden selv, naar netop denne haendelse naar den.
        if (feltAktivering) {
          const k = vej[0] || ev.target;
          const naaetFelt = (e2) => { if (e2 === ev) v.naaet.click = (v.naaet.click || 0) + 1; };
          try { k.addEventListener('click', naaetFelt, { once: true, capture: true }); v.paa.push([k, 'click', naaetFelt]); } catch (e) {}
          return;
        }
        const knude = vej[0] || ev.target;
        if ((ev.type === 'pointerenter' || ev.type === 'mouseenter') && knude !== maal && inde(maal, knude)) return;
        let d = tjek(${x}, ${y}, knude);
        if (d && inderOk && d.inside) d = null;
        if (d && v.sendt > 0 && (ev.type === 'pointerup' || ev.type === 'mouseup')) { v.urent = true; return; }
        if (d) { v.blokeret = d; v.delvis = v.sendt > 0; ev.preventDefault(); ev.stopImmediatePropagation(); return; }
        v.sendt++;
        if (v.kunAktivering && ev.type === 'click' && !inde(knude, v.felt)) {
          v.feltKlik = ev;
          setTimeout(() => { if (v.feltKlik === ev) v.feltKlik = null; }, 0);
          return;
        }
        if (ev.type === 'click' && v.tekstLabel && inde(knude, v.tekstLabel)) {
          v.tekstLabelKlik = ev;
          setTimeout(() => { if (v.tekstLabelKlik === ev) v.tekstLabelKlik = null; }, 0);
        }
        if (ev.type === 'click' && !inde(knude, maal) && maal.labels && Array.from(maal.labels).some((l) => inde(knude, l))) {
          v.labelKlik = ev;
          setTimeout(() => { if (v.labelKlik === ev) v.labelKlik = null; }, 0);
        }
        if (!(inde(knude, maal) || (!v.maalFelt && inde(maal, knude) && knude.tagName !== 'LABEL' && !!knude.matches &&
          knude.matches('button,a,summary,[role="button"],[role="link"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"]')))) {
          if (knude !== maal && inde(maal, knude)) v.forfader = true;
          return;
        }
        const type = ev.type;
        const naaet = (e2) => { if (e2 === ev) v.naaet[type] = (v.naaet[type] || 0) + 1; };
        try { knude.addEventListener(type, naaet, { once: true, capture: true }); v.paa.push([knude, type, naaet]); } catch (e) {}
      };
      v.ryd = () => {
        for (const t of typer) window.removeEventListener(t, v.fn, true);
        for (const [k, t, f] of v.paa) { try { k.removeEventListener(t, f, true); } catch (e) {} }
        v.paa = [];
        clearTimeout(v.udloeb);
      };
      for (const t of typer) window.addEventListener(t, v.fn, true);
      v.udloeb = setTimeout(() => v.ryd(), ${Number(levetid) || 10000});
      window.__bmcpVagt = v;
      return { armet: true };
    })()` });
  } catch { return null; }
  return r?.result?.value ?? null;
}

async function laesMaalVagt(tabId, x, y) {
  let r;
  try {
    r = await cdpSend(tabId, 'Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const v = window.__bmcpVagt, maal = window.__bmcpMaal;
      window.__bmcpVagt = null;
      try { delete window.__bmcpMaal; } catch (e) {}
      if (!v || !v.ryd) return { udskiftet: true };
      v.ryd();
      let fremmedRamme = null;
      if (${typeof x === 'number' && typeof y === 'number'}) {
        let p = document.elementFromPoint(${Number(x) || 0}, ${Number(y) || 0});
        for (let i = 0; i < 20 && p && p.shadowRoot; i++) { const n = p.shadowRoot.elementFromPoint(${Number(x) || 0}, ${Number(y) || 0}); if (!n || n === p) break; p = n; }
        let iMaalet = false;
        for (let n = p; n; n = n.parentNode || n.host) if (n === maal) { iMaalet = true; break; }
        if (p && /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(p.tagName || '') && !iMaalet) fremmedRamme = { tag: p.tagName, id: p.id || null, text: '' };
      }
      const trykNaaet = ((v.naaet.pointerdown || 0) + (v.naaet.mousedown || 0)) > 0;
      return { naaet: v.naaet, blokeret: v.blokeret, delvis: v.delvis, sendt: v.sendt, vaek: v.vaek, fremmedRamme, urent: !!v.urent, trykNaaet,
        kunAktivering: !!v.kunAktivering,
        skjultHele: !v.synligVedArm && document.visibilityState !== 'visible' };
    })()` });
  } catch { return null; }
  return r?.result?.value ?? null;
}

/** Vagtens dom som et haendelsesbevis (samme form som laesHaendelsesBevis). */
function vagtBevis(laest, typer) {
  if (!laest) return { landed: null };
  if (laest.blokeret) return { landed: false, blokeret: laest.blokeret, delvis: !!laest.delvis };
  // R66 (Astra, maalt i model): en vagt, der er vaek ved aflaesningen, beviser ikke en navigation (den kan vaere fjernet af
  // siden eller udloebet) - det er uvist, ikke ja.
  if (laest.udskiftet) return { landed: null };
  // R75: for en label med et felt er kun feltets aktiveringsklik (eller et klik paa feltet selv) et ja.
  // Kun for klik-beviser (click, dblclick): et hoejreklik eller en hover paa en label aktiverer ikke feltet og beviser sig selv.
  if (laest.kunAktivering && (typer.includes('click') || typer.includes('dblclick'))) {
    if (!laest.urent && (laest.naaet?.click || 0) > 0) return { landed: true };
  }
  else if (!laest.urent && typer.some((t) => (laest.naaet?.[t] || 0) > 0)) return { landed: true };
  // R67 (Astra): en fremmed ramme i punktet, og haendelsen naaede ikke maalet: covered + uvist, ogsaa naar noget blev sendt.
  if (laest.fremmedRamme) return { landed: null, blokeret: laest.fremmedRamme, iFremmedRamme: true, trykNaaet: !!laest.trykNaaet };
  // R65 (Astra, maalt i model): intet naaede maalet. I en synlig side kan en lytter undervejs have stoppet haendelsen - og
  // selv have handlet - saa det er uvist, ikke et nej med raad om at proeve igen.
  // R66 (Astra, maalt i model): synligheden blev maalt ved AFLAESNINGEN, saa en fane, der blev skjult efter handlingen, gav
  // et nej. Nej kraever nu, at siden var skjult baade ved armeringen og ved aflaesningen, og at intet blev set.
  if (laest.skjultHele && !laest.sendt && !laest.vaek) return { landed: false };
  return { landed: null };
}

async function armerHaendelsesBevis(tabId, type) {
  // Samme rolle for musen som armerTastBevis har for tasterne, og af samme grund: Chrome
  // KVITTERER for en CDP-kommando uden at love at siden fik den. For tasterne loej det
  // (maalt 13/9). For hover, double_click og right_click reddes svaret i dag af 1500 ms-fristen,
  // altsaa af et uheld og ikke af en maaling - og et uheld er ikke en vagt. Et element der er
  // daekket af et overlay, eller en side der sluger haendelsen, giver samme falske ja som
  // press_key gav paa Enter.
  const id = 'h' + Math.random().toString(36).slice(2, 10);
  // FUNDET 13/9 af Astra: her stod `await ...; return id;`. Resultatet blev kasseret, saa
  // antallet af armerede rammer kunne aldrig sammenlignes med antallet der svarede. En
  // hovedramme der ikke kunne armeres, mens én iframe svarede "ingen haendelse", blev doemt
  // `landed:false` - og et falsk NEJ er dyrere end det falske ja vi lige fjernede: agenten
  // gentager handlingen, og en Enter der allerede sendte formularen sender den én gang til.
  const armet = await indsproejt({
    target: { tabId, allFrames: true },
    injectImmediately: true,
    func: (nyId, haendelser) => {
      const p = (window.__bmcpHaendelse ||= {});
      if (p.fn) for (const t of [].concat(p.type || [])) window.removeEventListener(t, p.fn, true);
      p.id = nyId; p.type = haendelser; p.antal = 0;
      p.fn = () => { p.antal++; };
      for (const t of haendelser) window.addEventListener(t, p.fn, true);
    },
    args: [id, [].concat(type)],
  });
  return { id, rammer: armet.length };
}

async function laesHaendelsesBevis(tabId, bevis) {
  const { id, rammer } = bevis;
  let svar;
  try {
    svar = await indsproejt({
      target: { tabId, allFrames: true },
      // Uden den her venter Chrome paa at hver ramme bliver idle. En annonce-ramme der
      // long-poller bliver det aldrig, og saa haenger dommen paa noget der intet har med
      // haendelsen at goere. Armeringen havde den allerede; laesningen ikke.
      injectImmediately: true,
      func: (minId) => {
        const p = window.__bmcpHaendelse;
        if (!p || p.id !== minId) return { udskiftet: true };
        if (p.fn) for (const t of [].concat(p.type || [])) window.removeEventListener(t, p.fn, true);
        const r = { antal: p.antal };
        p.fn = null; p.id = null;
        return r;
      },
      args: [id],
    });
  } catch { return { landed: null }; }
  // FUNDET 13/9 af Fable, bevist mod den aegte kode: `udskiftet` betyder kun "maerket er vaek".
  // En ramme der ALDRIG havde maerket svarer det samme - og der kommer rammer til hele tiden
  // (annoncer, GTM, reCAPTCHA, indlejret video; hover holder 500 ms, rigeligt). Hovedrammen
  // sagde `antal:0`, annonce-rammen sagde `udskiftet`, og fire vaerktoejer svarede landed:true.
  // Det var et falsk JA i selve beviset - den loegn 1.29.2 bliver udgivet for at fjerne.
  //
  // Kun HOVEDRAMMENS udskiftning er en navigation. En underrammes er stoej, og den taeller
  // derfor hverken for eller imod: den er bare en ramme der ikke kunne maales.
  const r = svar.filter((x) => x && x.result).map((x) => ({ frameId: x.frameId, ...x.result }));
  if (r.some((x) => x.antal > 0)) return { landed: true };
  if (r.some((x) => x.udskiftet && x.frameId === 0)) return { landed: true, navigeret: true };
  // Kun rammer der faktisk MAALTE taeller. Faerre maalinger end armeringer betyder at en
  // armeret ramme ikke kunne laeses - og det kan ikke skelnes fra "ingen fik den". UVIST.
  const maalte = r.filter((x) => typeof x.antal === 'number');
  if (!rammer || maalte.length < rammer) return { landed: null };
  return { landed: false };
}

/** Samme tre-vejs dom som click og press_key. Ét sted, saa de ikke driver fra hinanden. */
function haendelsesSvar(bevis, grund, ekstra) {
  if (bevis.landed === true) {
    return { ok: true, landed: true, ...ekstra,
      ...(bevis.navigeret ? { note: 'The page navigated on the action.' } : {}) };
  }
  if (bevis.landed === null) {
    return { ok: true, landed: null, maybe_landed: true, ...ekstra,
      note: 'The action was sent, but whether the page received it could not be read. Check the page before trying again.' };
  }
  return { ok: false, landed: false, ...ekstra, error: grund,
    note: 'Chrome acknowledged it, but no listener in the tab received the event. The tab is probably in the ' +
          'background, and Chrome does not deliver mouse or keyboard input to a tab that is not the visible one in its ' +
          'window. Call browser_switch_tab and try again.' };
}

async function armerTastBevis(tabId, forventet) {
  // MAALT 13/9, live og kalibreret mod et kendt-sandt tilfaelde: i en baggrundsfane KVITTERER
  // Chrome for Input.dispatchKeyEvent og leverer ikke tasten. Ingen fejl, ingen frist. Musen
  // haenger og bliver derfor opdaget af 1500 ms-fristen; tasten goer ikke, og press_key svarede
  // ok:true paa en tast der aldrig kom frem. Det er den fejlklasse 1.29.1 blev udgivet for at
  // fjerne, og den var tilbage i vaerktoejet selv.
  //
  // Musen maaler sidens REAKTION (aftryk foer/efter). En tast maa lovligt ikke aendre noget -
  // Tab og Escape goer typisk intet synligt - saa reaktion duer ikke. Vi maaler LEVERING.
  // Lytteren plantes i udvidelsens EGEN verden (ISOLATED): siden kan hverken se eller fjerne
  // den, og sidens CSP rammer den ikke. Capture paa window er foerste led i kaeden, saa et
  // stopPropagation i siden kan ikke skjule at tasten blev leveret.
  const id = 'k' + Math.random().toString(36).slice(2, 10);
  // FUNDET 13/9 af Astra: her stod `p.sidst = e.key`, og dommen var `p.sidst === forventet`.
  // Lytteren sidder paa window i capture for hele fanen, saa skriver brugeren selv mens
  // agenten trykker, overskrives `sidst` og en tast der LANDEDE meldes som ikke-leveret.
  // Nu saettes et flag naar den ventede tast ses, og det kan ikke overskrives igen.
  const armet = await indsproejt({
    target: { tabId, allFrames: true },   // fokus kan staa i en iframe
    injectImmediately: true,
    func: (nyId, vent) => {
      const p = (window.__bmcpTast ||= {});
      if (p.fn) window.removeEventListener('keydown', p.fn, true);
      p.id = nyId; p.antal = 0; p.traf = false;
      // R126 (Astra): kun browserens egne haendelser taeller - et keydown, siden selv udsender (isTrusted: false), er intet bevis.
      p.fn = (e) => { if (!e.isTrusted) return; p.antal++; if (e.key === vent) p.traf = true; };
      window.addEventListener('keydown', p.fn, true);
    },
    args: [id, forventet],
  });
  return { id, rammer: armet.length };
}

// `enhverTast` (fill, R126): leveret = NOGEN ægte tast set, ikke kun den forventede, og en udskiftet hovedramme er uvist -
// en navigation beviser ikke, at tasterne kom frem. press_key beholder sin dom (den ventede tast; en navigation paa tasten
// er dens virkning).
async function laesTastBevis(tabId, bevis, { enhverTast = false } = {}) {
  const { id, rammer } = bevis;
  let svar;
  try {
    svar = await indsproejt({
      target: { tabId, allFrames: true },
      injectImmediately: true,
      func: (minId) => {
        const p = window.__bmcpTast;
        if (!p || p.id !== minId) return { udskiftet: true };  // navigation tog lytteren med
        if (p.fn) window.removeEventListener('keydown', p.fn, true);
        const r = { antal: p.antal, traf: !!p.traf };
        p.fn = null; p.id = null;
        return r;
      },
      args: [id],
    });
  } catch { return { landed: null }; }     // kunne ikke laeses: unknown, ikke nej
  const r = svar.filter((x) => x && x.result).map((x) => ({ frameId: x.frameId, ...x.result }));
  if (enhverTast) {
    if (r.some((x) => x.antal > 0)) return { landed: true };
    if (r.some((x) => x.udskiftet && x.frameId === 0)) return { landed: null, navigeret: true };
  }
  if (r.some((x) => x.antal > 0 && x.traf)) return { landed: true };
  // Samme regel som for musen: kun hovedrammens udskiftning er en navigation.
  if (r.some((x) => x.udskiftet && x.frameId === 0)) return { landed: true, navigeret: true };
  const maalte = r.filter((x) => typeof x.antal === 'number');
  if (!rammer || maalte.length < rammer) return { landed: null };
  return { landed: false };
}

// R8: én venten og én polltimer; det uafklarede scriptloefte faar kun ét saet reaktioner.
// Fristen er modtaget + 25 s (ogsaa tiden foer reserven). Serveren afviser efter 30 s
// i mcp-server/index.js:1105-1114; de sidste 5 s er margin til returvejen.
function scriptingClickMedDialog(tabId, selector, slut) {
  const dialogTilstand = dialogFane(tabId);
  const foer = dialogTilstand.boks || null;
  let senesteFoer;
  const varTilsluttet = debuggerAttached.has(tabId);
  let stoppet = false, sendt = false, ur;
  return new Promise((opfyld) => {
    const afslut = (udfald) => {
      if (stoppet) return;
      stoppet = true;
      clearTimeout(ur);
      chrome.tabs.onRemoved.removeListener(faneLukket);
      chrome.debugger.onDetach.removeListener(frakoblet);
      const boks = dialogTilstand.senesteUbesvaredeBoks;
      if (udfald.stop && sendt && boks && boks !== foer && boks !== senesteFoer && !boks.armering) {
        udfald.boks = boks;
      }
      opfyld({ ...udfald, sendt });
    };
    const faneLukket = (id) => { if (id === tabId) afslut({ stop: 'tab-closed' }); };
    const frakoblet = (source) => { if (source.tabId === tabId) afslut({ stop: 'debugger-detached' }); };
    const tjek = () => {
      if (stoppet) return true;
      if (fanerUnderLukning.has(tabId)) afslut({ stop: 'tab-closing' });
      else if (varTilsluttet && !debuggerAttached.has(tabId)) afslut({ stop: 'debugger-detached' });
      else if (Date.now() >= slut) afslut({ stop: 'timeout' });
      else {
        const boks = nyUbesvaretBoks(tabId, foer);
        if (boks) afslut({ boks });
      }
      return stoppet;
    };
    const poll = () => {
      if (!tjek()) ur = setTimeout(poll, Math.min(40, Math.max(0, slut - Date.now())));
    };
    chrome.tabs.onRemoved.addListener(faneLukket);
    chrome.debugger.onDetach.addListener(frakoblet);
    poll();
    if (stoppet) return;
    scriptingClick(tabId, selector, (options) => {
      // Efter elementopslaget, uden await mellem sidste kontrol og den faktiske afsendelse.
      // Et afsluttet kald maa aldrig sende klikket, heller ikke naar opslaget svarer sent.
      if (tjek()) return [];
      // 1.34 (#188): vagten mod udvidelsens egne sider venter paa fanens adresse, saa kontrollen og markeringen flyttes ind i
      // indsproejt: den koerer LIGE foer selve afsendelsen, stadig uden await imellem.
      return indsproejt(options, () => {
        if (tjek()) return false;
        // Historikken foer selve afsendelsen tilhoerer ikke klikket, heller ikke en boks besvaret under opslaget.
        senesteFoer = dialogTilstand.senesteUbesvaredeBoks;
        sendt = true;
        return true;
      });
    }).then(
      (svar) => { if (!tjek()) afslut({ svar }); },
      (fejl) => { if (!tjek()) afslut({ afvist: true, fejl }); },
    );
  });
}

async function scriptingClick(tabId, selector, sendKlik = (options) => indsproejt(options)) {
  try {
    // R57 (Opus, maalt i Chrome): reserven havde sin egen soegning (foerste eksakte match i en fast liste) og klikkede
    // med el.click(), som ikke rammer-tester - saa den klikkede sidens knap gennem en modal dialogs overlay. Maalet findes
    // nu af klikMaal, samme funktion som debugger-vejen, og et daekket maal klikkes ikke.
    const p = parseSelector(selector);
    const [maal] = await indsproejt({
      target: { tabId }, world: 'MAIN', func: klikMaal,
      args: p.type === 'css' ? [p.selector, null, null, true, false] : [null, p.text, p.tag, true, false],
    });
    const info = maal?.result;
    if (!info) return { ok: false, reason: 'not_found' };
    if (info.hidden) return { ok: false, reason: 'hidden', tag: info.tag };
    if (info.covered) return { ok: false, reason: 'covered', tag: info.tag, covered: info.covered, ...(info.text ? { text: info.text } : {}) };
    const [result] = await sendKlik({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        const el = window.__bmcpMaal;
        try { delete window.__bmcpMaal; } catch (e) {}
        if (!el || !el.isConnected) return { ok: false, reason: 'not_found' };
        // Sign-off 11/9 (Astra og Fable, begge reproduceret): paa en baggrundsfane blev et klik der krævede isTrusted,
        // eller kun lyttede paa pointerdown, meldt ok:true uden nogen virkning. Klikket maaler nu sidens reaktion med
        // samme aftryk og samme regel som debuggerens reserve (debuggerClick) - ingen backticks herinde.
        const hash = (s) => {
          let x = 2166136261;
          for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); }
          return (x >>> 0).toString(36);
        };
        const aftryk = () => {
          try {
            return document.querySelectorAll('*').length + '|' +
                   hash(document.body ? String(document.body.innerText) : '') + '|' +
                   location.href + '|' +
                   document.querySelectorAll('[aria-expanded="true"],[aria-selected="true"],[open],.open,.active').length + '|' +
                   document.querySelectorAll('input:checked,option:checked').length + '|' +
                   hash(Array.from(document.querySelectorAll('input,textarea,select')).map((e) => String(e.value || '')).join(' '));
          } catch (e) { return 'aftryk-fejlede'; }
        };
        const opts = { bubbles: true, cancelable: true, composed: true, view: window };
        // Et rigtigt klik sender pointerdown foer mousedown; Radix/shadcn aabner paa pointerdown.
        // MAALT 11/9 af Astra (efterproevning af 9814636): uden pointerType ("") handlede en side der reagerer paa ikke-mus-
        // pointere OG paa click to gange. En rigtig mus sender pointerType "mouse".
        const mus = { ...opts, pointerType: 'mouse', isPrimary: true, pointerId: 1, button: 0 };
        try { el.dispatchEvent(new PointerEvent('pointerdown', { ...mus, buttons: 1 })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mousedown', opts));
        try { el.dispatchEvent(new PointerEvent('pointerup', { ...mus, buttons: 0 })); } catch (e) {}
        el.dispatchEvent(new MouseEvent('mouseup', opts));
        // Aftrykket tages lige foer el.click(). MAALT 11/9 af Astra (e2e-review): taget foer mousedown blev en ripple klikbevis
        // (ok:true, nul handlinger; 1.29.0: fejl). En side der reagerer paa pointerdown, bliver derfor aerligt unknown.
        const foer = aftryk();
        el.click();
        // Maales i samme oejeblik som klikket. Astra (efterproevning af c1496d4): en anden maaling 200 ms senere gjorde et
        // uafhaengigt ur til klikbevis og et klik der navigerede i ventetiden til en fejl. En sen React-opdatering giver
        // derfor landed:false og maaske_landet - aerligt, aldrig en falsk succes.
        return { ok: true, tag: el.tagName, landed: aftryk() !== foer, detached: el.isConnected === false };
      },
    });
    return result?.result || { ok: false, reason: 'no_result' };
  } catch (e) {
    return { ok: false, reason: 'exception', error: e.message };
  }
}

// Try executeScript first, fall back to debugger on CSP error
async function safeExecuteScript(tabId, func, args = [], world = 'MAIN') {
  try {
    const [result] = await indsproejt({
      target: { tabId },
      func,
      args,
      ...(world === 'MAIN' ? { world: 'MAIN' } : {}),
    });
    return { result: result.result, usedDebugger: false };
  } catch (e) {
    if (e.message?.includes('Content Security Policy') || e.message?.includes('unsafe-eval')) {
      // CSP blocked — this is expected on Google, Stripe, Slack
      return { cspBlocked: true };
    }
    throw e;
  }
}

// ── Smart Selector Resolution ─────────────────────────────────────────────
// Supports CSS selectors AND text-based selectors:
//   "button:text(Get started)" → finds button containing "Get started"
//   "#my-id" → standard CSS selector
//   "text=Submit" → any element containing "Submit"

// ── Klikkets maal ──────────────────────────────────────────────────────────
// R57 (Opus, maalt i Chrome 9/10): `click text=Add` valgte den foerste «Add» i DOM-raekkefoelgen, ogsaa naar en modal
// dialog var aaben, og svarede ok:true, selv naar klikket ramte overlayet eller dialogens backdrop. Reserven (script-
// klikket) havde sin egen, simplere soegning og klikkede sidens knap gennem overlayet. Nu findes maalet EET sted, her:
//   - en aaben modal dialog (dialog:modal eller en synlig [aria-modal="true"]) soeges foerst, eksakt tekst foer delvis;
//   - ligger et andet element over maalets midtpunkt, meldes det i `covered`, og musevaerktoejerne klikker ikke.
// Funktionen er selvstaendig, saa den kan sendes som `func` til chrome.scripting OG som tekst til Runtime.evaluate.
// `gem` lægger elementet paa window.__bmcpMaal og dets daekningsregel paa window.__bmcpMaalTjek (til script-klikket og
// vagten i armerMaalVagt); `kunElement` returnerer selve elementet.
// 1.33 (privat rapport 2.1, MAALT i headless Chrome af to bedoemmere): browser_wait meldte found:true for tekst, ingen kan
// se. display:none gav finderens {found:false, hidden:true}, og wait tjekkede kun, at der kom et svar; visibility:hidden,
// opacity:0 og en tekst flyttet ud af siden (left:-9999px) faldt tilbage til et skjult match. CSS-vejen svarede ja til et
// element med display:none. Ét kriterium for begge veje: et match er synligt, naar det har en boks paa mindst 2 x 2 px, der
// ikke ligger helt foran sidens begyndelse, ikke er visibility:hidden/collapse, og hverken det eller en forfader har opacity 0
// eller er en lukket boks (hoejde eller bredde under 2 px med overflow skaaret af). Siden rulles ikke.
function ventMaal(sel, tekst, wantTag) {
  function collectAll(root, results) {
    for (const el of root.querySelectorAll('*')) {
      results.push(el);
      if (el.shadowRoot) collectAll(el.shadowRoot, results);
    }
    return results;
  }
  function alleDybt(root, s, ud) {
    for (const el of root.querySelectorAll(s)) ud.push(el);
    for (const n of root.querySelectorAll('*')) if (n.shadowRoot) alleDybt(n.shadowRoot, s, ud);
    return ud;
  }
  const forfader = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const synligt = (el) => {
    // display:none (ogsaa paa en forfader) og display:contents giver en boks paa 0 x 0 - stoerrelsen fanger dem.
    if (!el || !el.getBoundingClientRect) return false;
    // R173 (MAALT i headless Chrome 155): indhold i en lukket <details> og under content-visibility:hidden har en boks paa
    // 740 x 18 og ingen af stilene nedenfor - kun browserens egen checkVisibility ved, at det ikke tegnes.
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    // R174 (Opus, MAALT i Chrome 155): fast-reglen fra R173 gjorde indhold under folden i en FAST boks, der kan rulles (en lang
    // <dialog>.showModal(), en modal, en app-skal), «usynligt». Kun et aegte fast element taeller (offsetParent er null - et
    // fixed inde i en transform-forfader opfoerer sig som absolute), og kan der rulles mellem elementet og den faste boks, er
    // indholdet synligt, naar den faste boks selv er i vinduet.
    let fast = null, rul = false, rulVedFast = false, hopTil = null;
    // R177 (Astra, MAALT i modellen): tekst i en rullet INDRE rulleboks blev holdt op mod den ydre boks' begyndelse og meldt
    // skjult - men den indre boks kan rulles tilbage. For forfaedrene over en rulleboks taeller boksens plads paa de akser, den kan
    // rulles paa, ikke elementets.
    let m = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    // R176 (Opus, MAALT i Chrome 155): begyndelsen af en rulleboks er ikke altid oeverst til venstre. I rtl, row-reverse,
    // column-reverse og vertical-rl ligger den til hoejre eller nederst, og rulningen er negativ.
    const omvendt = (st, n) => {
      const wm = st.writingMode || 'horizontal-tb';
      const lodretSkrift = /^(vertical|sideways)/.test(wm);
      let x = lodretSkrift ? /-rl$/.test(wm) : st.direction === 'rtl';
      let y = false;
      if (/flex/.test(st.display || '') && !lodretSkrift) {
        if (st.flexDirection === 'row-reverse') x = !x;
        if (st.flexDirection === 'column-reverse') y = true;
      }
      if ((n.scrollLeft || 0) < 0) x = true;
      if ((n.scrollTop || 0) < 0) y = true;
      return { x, y };
    };
    for (let n = el, i = 0; n && i < 1000; n = forfader(n), i++) {
      const s = getComputedStyle(n);
      // R176 (Astra, MAALT i modellen): et fast element undslipper rulning og afskaering hos forfaedrene OVER sig - kun deres
      // opacity gaelder stadig. Et synligt fast barn uden for sin rulleforfaders boks blev ellers afvist. R176 (Opus, MAALT i
      // Chrome): det samme gaelder et absolut element og forfaedrene MELLEM det og dets indeholdende blok (offsetParent).
      const overFast = !!fast;
      if (hopTil && n === hopTil) hopTil = null;
      const sprunget = overFast || !!hopTil;
      const ruller = /(auto|scroll)/.test(s.overflowX + ' ' + s.overflowY);
      let naeste = null;
      if (!sprunget && n !== el && ruller) {
        rul = true;
        // R175 (Opus, MAALT i Chrome 155): «kan rulles» er ikke «kan naas». Indhold foer en rulleboks' begyndelse (en menu
        // skubbet ud med translateX(-100%), et link paa left:-9999px) kan aldrig rulles frem - begyndelsen pr. akse, se omvendt.
        const sb = n.getBoundingClientRect();
        const o = omvendt(s, n);
        const foerX = o.x ? m.left >= sb.right - (n.scrollLeft || 0) : m.right <= sb.left - (n.scrollLeft || 0);
        const foerY = o.y ? m.top >= sb.bottom - (n.scrollTop || 0) : m.bottom <= sb.top - (n.scrollTop || 0);
        if (foerX || foerY) return false;
        // R178 (Astra, MAALT i modellen): kun de akser, boksen kan rulles paa - ellers mistede en ydre, afskaerende boks tekstens
        // plads paa den akse, der ikke kan rulles frem, og gav en falsk «found».
        naeste = { ...m };
        if (/(auto|scroll)/.test(s.overflowX)) { naeste.left = sb.left; naeste.right = sb.right; }
        if (/(auto|scroll)/.test(s.overflowY)) { naeste.top = sb.top; naeste.bottom = sb.bottom; }
      }
      // R175 (Astra, MAALT i modellen): den YDRE faste ramme overskrev den indre - en fast skuffe uden for vinduet i en synlig,
      // rullebar fast ramme blev «synlig». Den inderste faste boks afgoer: den er placeret efter vinduet, ikke efter rammen.
      if (!fast && s.position === 'fixed' && n.offsetParent === null) { fast = n; rulVedFast = rul || (n !== el && ruller); }
      if (parseFloat(s.opacity) === 0) return false;
      if (!sprunget && n !== el && (s.overflowX !== 'visible' || s.overflowY !== 'visible')) {
        const b = n.getBoundingClientRect();
        if (b.width < 2 || b.height < 2) return false;
        // R173 (Astra, MAALT): tekst helt uden for en boks, der skaerer af (hidden/clip), talte som synlig. En boks, der kan
        // rulles (auto/scroll), skjuler ikke - som siden under folden.
        const skaerer = (v) => v === 'hidden' || v === 'clip';
        // Pr. akse (R174): overflow-x: hidden med overflow-y: auto skaerer kun vandret - lodret kan der rulles.
        if ((skaerer(s.overflowX) && (m.right <= b.left || m.left >= b.right))
          || (skaerer(s.overflowY) && (m.bottom <= b.top || m.top >= b.bottom))) return false;
      }
      if (naeste) m = naeste;
      // R177 (Astra, MAALT i Chrome 155 22/10): et fixed element under en transform-forfader opfoerer sig som absolute (det har en
      // offsetParent) - samme spring op til den indeholdende blok.
      if (!fast && !hopTil && (s.position === 'absolute' || s.position === 'fixed')) hopTil = n.offsetParent || null;
    }
    // R173 (Opus, MAALT i Chrome): et fast element (position:fixed, ogsaa via en forfader) ruller ikke med siden - det er kun
    // synligt i vinduet. En topbjaelke skubbet op med translateY(-100%) paa en rullet side og en skuffe skubbet ud til hoejre
    // med translateX(100%) talte som synlige.
    // Vinduets synlige flade er uden rullebjaelke (MAALT i Chrome 155: en skuffe skubbet ud med translateX(100%) stod paa x=1265
    // under en rullebjaelke paa 15 px, og innerWidth paa 1280 regnede den som i vinduet). R176 (Opus, MAALT): i quirks-tilstand
    // med vandret rullebjaelke giver document.scrollingElement fladen; documentElement giver hele dokumentet.
    const rod = document.scrollingElement || document.documentElement;
    // R175 (Opus, MAALT): i quirks-tilstand er documentElement.clientHeight hele dokumentets hoejde (4333 mod 713) - den mindste
    // af de to er vinduet.
    const bredde = Math.min(window.innerWidth, (rod && rod.clientWidth) || window.innerWidth);
    const hoejde = Math.min(window.innerHeight, (rod && rod.clientHeight) || window.innerHeight);
    const iVindue = (b) => b.right > 0 && b.bottom > 0 && b.left < bredde && b.top < hoejde;
    if (fast) return iVindue(r) || (rulVedFast && iVindue(fast.getBoundingClientRect()));
    // Sidens begyndelse. R176 (Opus, MAALT i Chrome): indhold rullet forbi i en rulleboks har negative sidekoordinater, men kan
    // naas ved at rulle boksen - for indhold i en rulleboks afgoer den yderste rulleboks' plads (m). Paa en rtl-side ligger
    // sidens vandrette begyndelse til hoejre; der gaelder kun den lodrette.
    const b = m;
    const sideRtl = getComputedStyle(document.documentElement || document.body || el).direction === 'rtl';
    return (sideRtl || b.right + window.scrollX > 0) && b.bottom + window.scrollY > 0;
  };
  // Tekst i script, style, template, noscript og title vises aldrig. MAALT i headless Chrome: et <script> med ordet gjorde
  // ellers ordet «paa siden», og <body> - hvis textContent ogsaa rummer scriptets tekst - blev regnet for synlig.
  const IKKE_VIST = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'TITLE']);
  const vistTekst = (el) => {
    let ud = '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      let skjult = false;
      for (let n = t.parentNode; n && n !== el.parentNode; n = n.parentNode) if (IKKE_VIST.has(n.nodeName)) { skjult = true; break; }
      if (!skjult) ud += t.data;
    }
    return ud;
  };
  // R173 (Astra, MAALT i side-modellen): det inderste match afgjorde sagen - en synlig knap med en skjult <span>Saved</span>
  // blev godkendt, «Sa<span skjult>ved</span>» ogsaa, og et synligt «Saved» med en skjult kopi inden i blev overset. Nu
  // afgoer den SYNLIGE tekst: tekstnoder, hvis eget element kan ses, i dokumentets raekkefoelge.
  const kendt = new Map();
  const vises = (el) => { if (!kendt.has(el)) kendt.set(el, synligt(el)); return kendt.get(el); };
  // 1.34-review F3 (19/11): `spor` (valgfrit) er et kort, hvis noegler er de elementer, hvis EGEN synlige tekst skal bruges
  // bagefter. Gaas en rod igennem med det, faar hvert af dem sin plads i rodens tekst ({ hold, fra, til }). Et elements bidrag
  // til rodens tekst er det, synligTekst(element) giver alene: samme gennemgang, samme cache (vises), og intet afhaenger af
  // teksten foer det. Saa er udsnittet den samme tekst, uden at elementets undertrae gaas igennem igen.
  const synligTekst = (rod, spor) => {
    let ud = '';
    const hold = spor ? { tekst: '' } : null;
    // R175 (Astra, MAALT i modellen): en TreeWalker over tekst lagde en <select>s etiket EFTER al den oevrige tekst, saa
    // «Sa<select>…</select>ved» blev til «Saved». Traeet gaas nu igennem i tegnet raekkefoelge, og en lukket <select>
    // bidrager paa sin egen plads med det, den viser - adskilt fra naboerne.
    const tekstNode = (t, ejer) => {
      // R173 (Opus, MAALT i Chrome): tekst direkte i et display:contents-element (fx et #root) tegnes i en forfaders boks.
      for (let i = 0; i < 50 && ejer.parentElement && getComputedStyle(ejer).display === 'contents'; i++) {
        if (getComputedStyle(ejer).visibility !== 'visible') break;   // en skjult contents-forfader skjuler ogsaa teksten
        ejer = ejer.parentElement;
      }
      if (vises(ejer)) ud += t.data;
    };
    // Et element bidrager efter samme regler, hvad enten det er roden eller et barn. R176 (Astra, MAALT i modellen): en
    // <option label> som SOEGEROD (option:text(...)) fik sin tekst talt - kun et barn fik label-reglen.
    // 1.34-review F3, Astra 21/11 (MAALT i modellen): et separat bidrag-kald gav ét funktionsniveau mere pr. DOM-niveau, saa et
    // traee 2.000 bokse dybt sprængte stakken (RangeError), hvor 0f3a248 svarede found:true. Derfor ét niveau: element -> gaa.
    const element = (c) => {
      const fra = ud.length;
      if (IKKE_VIST.has(c.nodeName)) {
        // intet bidrag
      } else if (c.nodeName === 'SELECT' && !c.multiple && !(c.size > 1)) {
        // En lukket <select> viser den valgte options etiket - en ikke-tom label, ellers optionens tekst (HTML-standarden).
        const o = c.options && c.options[c.selectedIndex];
        const vist = o ? ((o.getAttribute && o.getAttribute('label')) || o.textContent || '') : '';
        if (vist && vises(c)) ud += '\n' + vist + '\n';
      } else if (c.nodeName === 'OPTION' && c.getAttribute && c.getAttribute('label')) {
        // R174 (Astra): i en aaben liste viser en option med label sin label, ikke sin tekst.
        if (vises(c)) ud += '\n' + c.getAttribute('label') + '\n';
      } else {
        gaa(c, c);
      }
      if (spor && spor.has(c)) spor.set(c, { hold, fra, til: ud.length });
    };
    const gaa = (n, ejer) => {
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) { if (ejer) tekstNode(c, ejer); continue; }
        if (c.nodeType === 1) element(c);
      }
    };
    // Tekst direkte i en shadow root tegnes i vaertens boks.
    if (rod.nodeType === 1) element(rod);
    else gaa(rod, rod.host || null);
    if (hold) hold.tekst = ud;
    return ud;
  };
  if (tekst != null) {
    // #84 (review 30/10): a no-break space, a tab or a double space counts as one space, in the page's text and in the
    // selector - the rule text= follows when it clicks. Like text=, there are two matches. Partial: a line break is not a
    // space, so a phrase split across two blocks is not found. Exact (18/11, «the same rule there»): an element whose
    // whole text, with every run of whitespace as one space, is the phrase - so a label broken over two source lines
    // inside one control is found, as text= finds it when it clicks.
    const enLinje = (s) => (/[^\S ]| {2}/.test(s) ? s.replace(/\s+/g, (m) => (/[\n\r\u2028\u2029]/.test(m) ? '\n' : ' ')) : s);
    const enRum = (s) => (/[^\S ]| {2}/.test(s) ? s.replace(/\s+/g, ' ') : s);
    const soeg = enLinje(String(tekst));
    const soegHel = enRum(String(tekst).trim());
    const hel = (s) => enRum(s.trim()) === soegHel;
    const harTekst = (s) => enLinje(s).includes(soeg) || hel(s);
    const tag = wantTag ? String(wantTag).toUpperCase() : null;
    const alle = collectAll(document, []);
    const m = alle.filter((el) => (!tag || el.tagName === tag) && !IKKE_VIST.has(el.tagName)
      && harTekst(el.textContent || '') && harTekst(vistTekst(el)));
    // Uden tag: den synlige tekst i dokumentet og i hver shadow root (tekst over en skyggegraense laeses ikke som én).
    // Med tag: den synlige tekst i hvert element af den slags. R174 (Astra): her filtreredes foerst paa den raa textContent,
    // saa «Sa<span skjult>X</span>ved» blev fundet som text=Saved, men overset som button:text(Saved).
    const roedder = [document, ...alle.filter((el) => el.shadowRoot).map((el) => el.shadowRoot)];
    // 1.34-review F3 (19/11): den eksakte match gik hver kandidats undertrae igennem igen. Er frasen paa siden men skjult - det
    // typiske, mens der ventes - er html, body og hver omsluttende boks kandidater, og prisen pr. poll var dybde x side i stedet
    // for 1 x side. Nu laeses kandidaternes egen synlige tekst ud af roedderne, som alligevel gaas igennem foerst (naar m.some
    // naas, er de alle gaaet igennem). Et element, rodgennemgangen ikke gaar ind i (optionerne i en lukket <select>, indhold i et
    // IKKE_VIST-element), gaas igennem alene som foer.
    const spor = new Map(tag ? [] : m.map((el) => [el, null]));
    const egenSynligTekst = (el) => {
      const s = spor.get(el);
      return s ? s.hold.tekst.slice(s.fra, s.til) : synligTekst(el);
    };
    const synlig = tag
      ? alle.some((el) => el.tagName === tag && harTekst(synligTekst(el)))
      : roedder.some((rod) => harTekst(synligTekst(rod, spor))) || m.some((el) => hel(egenSynligTekst(el)));
    // Det, der kan ses, findes ogsaa paa siden (R174, Astra: tekst direkte i en shadow root gav synlig:true, paaSiden:false).
    return { synlig, paaSiden: m.length > 0 || synlig };
  }
  const matches = alleDybt(document, sel, []);
  return { synlig: matches.some(synligt), paaSiden: matches.length > 0 };
}

function klikMaal(sel, tekst, wantTag, gem, kunElement, ingenRul) {
  // Interactive controls we prefer to actually click. Fixes the class of bug where a
  // text match lands on a large CONTAINER (e.g. Angular Material <mat-nav-list>,
  // toolbar, list-item) whose center is NOT over the real <button> - so the trusted
  // click misses and menus/dropdowns never open.
  const CLICKABLE = 'a,button,summary,label,[role="button"],[role="menuitem"],' +
    '[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="tab"],' +
    '[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[onclick],' +
    '[mat-button],[mat-raised-button],[mat-stroked-button],[mat-flat-button],' +
    '[mat-icon-button],[mat-fab],[mat-mini-fab],[mat-menu-item],[mat-list-item],' +
    'mat-checkbox,mat-slide-toggle,mat-radio-button';
  function collectAll(root, results) {
    for (const el of root.querySelectorAll('*')) {
      results.push(el);
      if (el.shadowRoot) collectAll(el.shadowRoot, results);
    }
    return results;
  }
  function queryDeep(root, s) {
    const el = root.querySelector(s);
    if (el) return el;
    for (const node of root.querySelectorAll('*')) {
      if (node.shadowRoot) { const f = queryDeep(node.shadowRoot, s); if (f) return f; }
    }
    return null;
  }
  // Ligger n i maal - ogsaa paa tvaers af shadow roots? R71 (Astra): i den flade kaede, saa en knaps eget slottede ikon er knappens.
  function inde(n, maal) {
    for (let i = 0; n && i < 1000; i++) { if (n === maal) return true; n = n.assignedSlot || n.parentNode || n.host; }
    return false;
  }
  // R61 (Astra og Opus, maalt): en modal i en aaben shadow root blev ikke fundet, selv om tekstsoegningen gaar gennem
  // shadow roots; en lukket skuffe med aria-modal, skubbet ud af billedet, blev valgt; og af to stablede dialoger blev
  // den foerste i DOM valgt, ikke den oeverste. Dialogen soeges nu i de samme elementer som teksten, den skal ligge i
  // vinduet, og af flere er det den, der ligger oeverst ved sit eget midtpunkt.
  function aabenDialog(all) {
    const iRuden = (r) => r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    // Dialogens synlige rektangel. R62 (Opus): Tailwind/Headless UI saetter aria-modal paa en indpakning med hoejde 0, hvor
    // alle boern er fixed - saa er rektanglet foreningen af de synlige boern. R63 (Astra): det samme rektangel bruges ogsaa,
    // naar to dialoger sammenlignes; foer blev to tomme indpakninger uafgjort, og den sidste i DOM vandt.
    const visRekt = (d) => {
      const egen = d.getBoundingClientRect();
      if (egen.width > 0 && egen.height > 0) return egen;
      let l = Infinity, o = Infinity, h = -Infinity, u = -Infinity;
      for (const b of Array.from(d.querySelectorAll ? d.querySelectorAll('*') : []).slice(0, 200)) {
        const bs = getComputedStyle(b);
        if (bs.visibility === 'hidden' || bs.display === 'none') continue;
        const r = b.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        l = Math.min(l, r.left); o = Math.min(o, r.top); h = Math.max(h, r.right); u = Math.max(u, r.bottom);
      }
      return h > l ? { left: l, top: o, right: h, bottom: u, width: h - l, height: u - o } : egen;
    };
    const iVinduet = (d) => {
      const cs = getComputedStyle(d);
      if (cs.visibility === 'hidden' || cs.display === 'none') return false;
      return iRuden(visRekt(d));
    };
    const kandidater = all.filter((d) => {
      let modal = false;
      try { modal = d.matches('dialog:modal'); } catch (e) {}
      return (modal || (d.getAttribute && d.getAttribute('aria-modal') === 'true')) && iVinduet(d);
    });
    if (kandidater.length < 2) return kandidater[0] || null;
    // R62 (Astra, maalt i model): to forskudte dialoger kan begge ligge oeverst ved deres EGET midtpunkt. Hvem der ligger
    // oeverst, afgoeres derfor dér hvor de overlapper: den valgte maa ikke ligge under nogen anden kandidat.
    // R64 (Astra, maalt i model): foreningsrektanglet om to adskilte paneler omsluttede ogsaa hullet imellem, og punktet
    // landede dér. Nu sammenlignes de synlige bokse parvis, og punktet tages i en ægte overlapning.
    const bokse = (d) => {
      const egen = d.getBoundingClientRect();
      if (egen.width > 0 && egen.height > 0) return [egen];
      return Array.from(d.querySelectorAll ? d.querySelectorAll('*') : []).slice(0, 200).filter((b) => {
        const bs = getComputedStyle(b);
        const r = b.getBoundingClientRect();
        return bs.visibility !== 'hidden' && bs.display !== 'none' && r.width > 0 && r.height > 0;
      }).map((b) => b.getBoundingClientRect()).slice(0, 50);
    };
    const over = (a, b) => {
      for (const ra of bokse(a)) for (const rb of bokse(b)) {
        const l = Math.max(ra.left, rb.left, 0), r = Math.min(ra.right, rb.right, window.innerWidth);
        const t = Math.max(ra.top, rb.top, 0), u = Math.min(ra.bottom, rb.bottom, window.innerHeight);
        if (r <= l || u <= t) continue;
        const h = dybtPunkt((l + r) / 2, (t + u) / 2);
        if (inde(h, a) && !inde(h, b)) return true;
        if (inde(h, b) && !inde(h, a)) return false;
      }
      return null;
    };
    const oeverst = kandidater.filter((d) => kandidater.every((o) => o === d || over(d, o) !== false));
    return (oeverst.length ? oeverst : kandidater)[(oeverst.length ? oeverst : kandidater).length - 1];
  }
  function findTekst() {
    const all = collectAll(document, []);
    const tag = wantTag ? String(wantTag).toUpperCase() : null;
    const tagOk = (el) => !tag || el.tagName === tag;
    // MEASURED 2026-10-22 (login.yahoo.com, English UI; demo/text-selector-whitespace): Yahoo writes its labels with a
    // no-break space before the last word ("Create app password"), so `text=Create app password` found nothing.
    // Any run of whitespace - no-break spaces, tabs, line breaks, double spaces - now counts as one space, on both
    // sides. The test before the replace keeps the common case (plain single spaces) from copying every element's text.
    const enRum = (s) => (/[^\S ]| {2}/.test(s) ? s.replace(/\s+/g, ' ') : s);
    // #84 review (30/10): in the PARTIAL match a line break is not a space. In textContent, a line break from the source
    // nearly always stands between two blocks (<h3>Delete</h3>\n<p>account settings are kept</p>), and a phrase that only
    // exists across it would make the block around both a confident click. The exact match still counts it as a space,
    // so a label broken over two source lines inside one control is found.
    const enLinje = (s) => (/[^\S ]| {2}/.test(s) ? s.replace(/\s+/g, (m) => (/[\n\r\u2028\u2029]/.test(m) ? '\n' : ' ')) : s);
    const soeg = enRum(String(tekst).trim());
    const soegDelvis = enLinje(String(tekst).trim());
    // MEASURED 2026-10-22 (demo/text-selector-script): the source of a <script> - or <style>, <noscript>, <template> - is
    // no text on the page, but textContent includes it. A <script> that mentioned a label was picked, and the answer was
    // "Element found but not visible (0x0)" with tag SCRIPT, when the honest answer was "not found". Such an element is
    // no candidate, and its source does not count in the text of the elements around it either.
    const IKKE_TEKST = 'script,style,noscript,template';
    // #87 review (30/10): and the HTML <title> - the tab's name, never drawn on the page - which browser_wait skips too. By
    // nodeName, as wait does: an SVG <title> (nodeName "title") names an icon and stays text. An HTML <title> holds only text.
    const ikkeTekst = (el) => el.nodeName === 'TITLE' || !!(el.matches && el.matches(IKKE_TEKST));
    // #87 review: the cheap textContent pre-check browser_wait uses. An element whose textContent does not hold the label
    // cannot show it, so the walk over its text nodes below runs only where the label can be.
    const kanHolde = (el) => enRum(el.textContent || '').includes(soeg);
    const tekstAf = (el) => {
      if (!el.querySelector || !el.querySelector(IKKE_TEKST + ',title')) return el.textContent || '';
      let ud = '';
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const p = n.parentElement;
        if (!p || !(p.closest(IKKE_TEKST) || p.nodeName === 'TITLE')) ud += n.data;
      }
      return ud;
    };
    // Map a matched element to the ACTIONABLE control: itself if clickable, else the
    // nearest clickable ancestor (only if its own text isn't much larger than the match,
    // so we don't grab a whole toolbar), else a clickable descendant.
    function toClickable(el) {
      if (el.matches && el.matches(CLICKABLE)) return el;
      const anc = el.closest && el.closest(CLICKABLE);
      if (anc && (anc.textContent || '').trim().length <= tekst.length + 40) return anc;
      // R68 (Opus, maalt i Chrome, ogsaa i 1.30.1): `text=Ordre 7` paa et kort valgte det FOERSTE klikbare barn - kortets
      // Slet-knap - og slettede med ok:true. Et barn vaelges nu kun, naar teksten staar i det; ellers er maalet elementet
      // med teksten, og en handling inde i det er en daekning.
      const desc = el.querySelector && el.querySelector(CLICKABLE);
      if (desc && enRum(tekstAf(desc)).includes(soeg)) return desc;
      return el;
    }
    // #70 (sider med skjulte kopier af knapper): `text=Send` stoppede ved en skjult foerste «Send» og meldte
    // «not visible», skoent en synlig knap med samme tekst fandtes. Et maal
    // med en boks og uden visibility:hidden foretraekkes nu; findes der kun skjulte, vaelges som foer, og svaret siger det.
    const synlig = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    function pick(kandidater, test, kunSynlige) {
      const matches = kandidater.filter((el) => tagOk(el) && !ikkeTekst(el) && kanHolde(el) && test(tekstAf(el).trim()));
      if (!matches.length) return null;
      // Prefer the INNERMOST matches (an element that is not an ancestor of another match).
      const inner = matches.filter((el) => !matches.some((o) => o !== el && el.contains && el.contains(o)));
      const pool = inner.length ? inner : matches;
      // Prefer a match that resolves to a real interactive control.
      for (const el of pool) {
        const c = toClickable(el);
        if (c && c.matches && c.matches(CLICKABLE) && (!kunSynlige || synlig(c))) return c;
      }
      // R93 (Opus, maalt i Chrome): en synlig <h2>Settings</h2> slog en skjult <button>Settings</button>, og klikket gik til
      // overskriften med ok:true. Foerste gennemgang tager derfor kun synlige KLIKBARE maal; ellers som foer.
      return kunSynlige ? null : toClickable(pool[0]);
    }
    const eksakt = (t) => enRum(t) === soeg;
    const delvis = (t) => t && enLinje(t).includes(soegDelvis);
    const dlg = aabenDialog(all);
    const iDlg = dlg ? all.filter((el) => inde(el, dlg)) : null;
    const kaede = (s) => dlg
      ? pick(iDlg, eksakt, s) || pick(all, eksakt, s) || pick(iDlg, delvis, s) || pick(all, delvis, s)
      // Exact match first, then partial fallback.
      : pick(all, eksakt, s) || pick(all, delvis, s);
    return kaede(true) || kaede(false);
  }
  // Hvad ligger oeverst ved punktet? Elementet selv, noget inde i det, en forfader (klikket bobler gennem den), dets
  // label eller dets egen knap/link-ramme er ikke en daekning. Alt andet er: et overlay, en backdrop, en anden dialog.
  function dybtPunkt(x, y) {
    let hit = document.elementFromPoint(x, y);
    for (let i = 0; i < 20 && hit && hit.shadowRoot; i++) {
      const indre = hit.shadowRoot.elementFromPoint(x, y);
      if (!indre || indre === hit) break;
      hit = indre;
    }
    return hit;
  }
  // R61 (Opus, maalt i Chrome): en forfader under midtpunktet blev regnet for «ikke daekning, klikket bobler gennem den».
  // Men saa gaar klikket til forfaderen og naar aldrig maalet - et deaktiveret link (pointer-events:none), en knap med
  // visibility:hidden, en afklippet slide og en skjult afkrydsning svarede ok:true uden at maalet fik klikket. En forfader
  // er nu ogsaa en daekning, medmindre den er maalets egen knap-, link- eller label-ramme.
  function daekketAf(el, x, y) {
    const hit = dybtPunkt(x, y);
    if (!hit) return { tag: null, id: null, text: '', outside: true };
    return daekketVed(el, hit);
  }
  // R65 (Astra, maalt i model): samme regel for den knude, der faktisk fik en haendelse - maalvagten doemmer hver haendelse
  // paa sin knude, ikke kun den foerste i punktet.
  // HTML-standardens «interactive content»: et klik dér aktiverer ikke en omsluttende labels felt.
  // R74 (Astra, laest): `object` staar ikke paa standardens nuvaerende liste; dens reservetekst er almindelig tekst.
  const INTERAKTIV = 'a[href],button,input,select,textarea,details,embed,iframe,audio[controls],video[controls],img[usemap],label';
  // R66 (Astra): en handling er alt det, klikMaal selv regner for klikbart (CLICKABLE), plus input-knapper. (Flyttet herop i R74,
  // saa ogsaa label-rammen nedenfor kan bruge den.)
  const HANDLING = CLICKABLE + ',input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]';
  // R75 (Opus, maalt i Chrome med Element UI og Base UI-DOM): i en label er en boks med rollen checkbox, switch eller radio
  // feltets egen (el-checkbox__input, Base UI's span role=checkbox) - ikke en anden kontrol. Det samme er alt, der rummer
  // labelens felt eller ligger i det (et custom-felts egen boks i dets skygge, el-checkbox'ens span om sit input).
  const FELTROLLE = '[role="checkbox"],[role="switch"],[role="radio"]';
  const iLabelHandling = (n) => !!n.matches && n.matches(INTERAKTIV + ',' + HANDLING);
  // R76 (Astra, maalt i model): en rolle alene beviser ikke, hvilket felt kontrollen hoerer til - en selvstaendig span med
  // role=checkbox og onclick ved siden af labelens synlige input slap igennem. En boks med feltrolle er derfor kun feltets
  // egen, naar labelens felt er skjult (Base UI, sr-only: inputtet er 1x1 px, og boksen er dets synlige stedfortraeder);
  // ellers skal den rumme feltet eller ligge i det.
  const feltSkjult = (felt) => { if (!felt || !felt.getBoundingClientRect) return false; const r = felt.getBoundingClientRect(); return r.width * r.height <= 1; };
  // R76 (Opus, maalt i Chrome): en div med onclick («aabn detaljer») om feltet blev regnet for feltets egen, og dens handling koerte
  // to gange med landed:true. En beholder om feltet er kun feltets egen, naar den ikke selv er en handling - eller er en boks med
  // feltrolle (el-checkbox__input om sit input).
  const boksRolle = (n) => !!n.matches && n.matches(FELTROLLE) && !n.matches(INTERAKTIV);
  // R77 (Opus, maalt i Chrome med rigtig Base UI 1.9.0): ved et skjult felt blev ENHVER rolle-boks i labelen feltets egen, saa en
  // anden kontrol (en nyhedsbrevs-switch) fik klikket med landed:true. Stedfortraederen ligger lige ved siden af sit skjulte input
  // (Base UI: boksen umiddelbart foer; et sr-only input foer sin switch); en anden kontrol goer ikke.
  const naboTil = (n, felt) => {
    const p = n.parentNode;
    if (!p || p !== felt.parentNode || !p.children) return false;
    const born = Array.from(p.children);
    if (Math.abs(born.indexOf(n) - born.indexOf(felt)) !== 1) return false;
    // R78 (maalt i Chrome med rigtig Base UI 1.9.0): en anden switch kan ligge lige efter det skjulte input, mens den rigtige boks
    // ligger lige foer. Er der flere rolle-bokse i labelen, er stedfortraederen ikke entydig, og ingen af dem er feltets egen.
    // R78 (Astra, maalt i model): optaellingen skete i felt.labels[0], ogsaa naar boksen laa i en anden af feltets labels. Det er
    // den label, der rummer boksen, der taeller.
    // R79 (Astra, maalt i model): et form-associeret custom-felt har ingen offentlig `labels`, saa ingen label blev fundet, og
    // kandidaten blev godtaget uden optaelling; og querySelectorAll saa hverken bokse i aabne shadow roots eller slottede bokse.
    // Labelen findes nu ogsaa via label.control, og boksene taelles i hele det flade traee under den (som daekningen ser det).
    // R80 (Astra, maalt i model): en tom offentlig labels-liste sprang label.control-opslaget over, og uden label blev boksen
    // godtaget uden optaelling; og ved indlejrede labels blev den yderste valgt, saa dens bokse talte med. Labelen er nu den
    // naermeste label om boksen, den skal have feltet som control, og uden en saadan er boksen ikke feltets.
    let lab = null;
    for (let l = n.assignedSlot || n.parentNode || n.host, i = 0; l && i < 1000; l = l.assignedSlot || l.parentNode || l.host, i++) {
      if (l.tagName === 'LABEL') { lab = l.control === felt ? l : null; break; }
    }
    if (!lab) return false;
    const alle = collectAll(document, []);
    return alle.filter((k) => k !== lab && inde(k, lab) && !!k.matches && k.matches(FELTROLLE) && !k.matches(INTERAKTIV)).length === 1;
  };
  const egenBoks = (n, felt) => !!felt && (inde(n, felt) ||
    (inde(felt, n) && (!n.matches || !n.matches(HANDLING) || boksRolle(n))) ||
    (boksRolle(n) && feltSkjult(felt) && naboTil(n, felt)));
  const feltetSelv = egenBoks;
  const lukket = (k) => (k && k.tagName === 'INPUT' && String(k.getAttribute('type') || '').toLowerCase() === 'hidden' ? null : k);
  function daekketVed(el, hit) {
    if (inde(hit, el)) {
      // R64 (Opus' etiket.html, maalt i Chrome 9/10): `click text=Jeg accepterer` fandt labelen, men dens midtpunkt laa paa
      // et link inde i den. Linket fik klikket, afkrydsningen intet, og svaret var ok:true: et klik paa interaktivt indhold
      // i en label aktiverer ikke labelens felt (HTML-standarden). En anden kontrol i en labels punkt er derfor en daekning;
      // labelens eget felt er ikke.
      // R65 (Opus, maalt i Chrome): reglen brugte CLICKABLE - men et link uden href, en span med role=button eller onclick
      // afkrydser feltet med en rigtig mus. Chrome foelger HTML-standardens «interactive content», og det goer reglen nu.
      // R65 (Opus' r65-kortbarn.html, maalt i Chrome): et kort med en Slet-knap i midten svarede ok:true, og Slet blev udfoert -
      // kortets eget klik kom aldrig. En HANDLING inde i maalet er derfor en daekning for ethvert maal; et felt inde i maalet
      // er det ikke (det er saadan en combobox-beholder virker).
      // R66 (Astra, maalt i model): handlingen var kun native knapper og links - en Slet som span role=button eller span med
      // onclick kom igennem med ok:true. Nu er en handling alt det, klikMaal selv regner for klikbart (CLICKABLE), plus
      // input-knapper.
      const erLabel = el.tagName === 'LABEL';
      // R69 (Astra, maalt i model): closest() krydser ikke en aaben shadow root, saa en role=button-vaert uden om en span i
      // dens shadow root blev aldrig set, og Slet koerte med ok:true. Kaeden gaas derfor knude for knude (parentNode || host).
      let indre = null;
      // R66 (Opus, maalt i Chrome): et WordPress-menupunkt (li med sit link), et produktkort med et billedlink og et kort med
      // et «stretched link» blev afvist - linket ER den passive beholders egen handling. Er maalet ikke selv klikbart, er et
      // link inde i det derfor ikke en daekning; en knap eller en anden handling (Slet paa et kort) er det stadig.
      const klikbartMaal = !!el.matches && (el.matches(CLICKABLE) || (!!el.getAttribute && el.getAttribute('tabindex') !== null));
      // R67 (Astra, maalt i model): `<a role="button" onclick="slet()">` i et passivt kort blev fritaget som «link». Kun et
      // rigtigt link er beholderens egen handling: et a med adresse (eller role=link), uden knaprolle og uden onclick.
      // R67 (Opus, maalt i Chrome): og en role=button uden om et ikon-link blev aldrig set, fordi closest standsede ved linket.
      // Er det fundne et rent link, ses der videre ud; en knap uden om det er handlingen.
      // R68 (Opus, maalt i Chrome): `href="#"`, `javascript:` og en rolle som menuitem blev godtaget som «adresse» - Reacts
      // <a href="#" onClick> slettede med ok:true. Et rent link har en rigtig adresse og ingen anden rolle end link.
      const etLink = (n) => {
        const rolle = String((n.getAttribute && n.getAttribute('role')) || '');
        if (n.getAttribute('onclick') !== null || (rolle && rolle !== 'link')) return false;
        // R69 (Opus, maalt i Chrome): en <span role="link"> med en lytter slettede med ok:true - den har ingen adresse og
        // virker kun via script. Kun et <a> kan vaere et rent link.
        if (n.tagName !== 'A') return false;
        const href = n.getAttribute('href');
        if (href === null) return false;
        // R69 (Astra, maalt i model): `java\nscript:` og en tabulator i protokollen er javascript:-adresser for browseren, men
        // ikke for et regulaert udtryk paa den raa attribut. Adressen renses som URL-parseren goer det (tabulatorer og
        // linjeskift fjernes overalt, styre- og mellemrumstegn i enderne), foer den proeves.
        const a = href.replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+|[\u0000- ]+$/g, '');
        // R71 (Astra): et bart # afvises ikke foer opløsningen - med <base> andetsteds peger det paa et andet dokument.
        if (a === '' || /^javascript:/i.test(a)) return false;
        // R70 (Opus, maalt i Chrome): `<sti>#!` og `<hele adressen>#` peger paa samme dokument og slettede med ok:true - reglen
        // saa kun paa href, der begyndte med #. Adressen oploeses nu som browseren goer det (mod baseURI): peger den paa et
        // andet dokument, eller paa samme uden fragment (en genindlaesning), er den rigtig; ellers gaelder fragmentreglen.
        let u = null;
        // R71 (Opus, maalt i Chrome): med <base> et andet sted (Angulars <base href="/">) blev `#!` en «rigtig adresse», og Slet
        // koerte med ok:true. Et link, der kun er et fragment, er i praksis en pladsholder og laeses derfor mod siden selv (en
        // bevidst afvisning: en rigtig mus ville indlaese base-siden).
        try { u = new URL(a, a[0] === '#' ? document.URL : document.baseURI); } catch (e) {}
        if (!u || u.protocol === 'javascript:') return false;
        const udenFrag = (s) => String(s).replace(/#.*$/, '');
        if (!u.href.includes('#') || udenFrag(u.href) !== udenFrag(document.URL)) return true;
        // R69 (Opus, maalt i Chrome): `#!`, `#0` og `#slet` med en lytter slettede med ok:true. Et fragment, hvis maal ikke
        // findes paa siden, flytter intet af sig selv (kun et script giver det en virkning); det goer et spring til linket
        // selv eller til noget, der rummer det, heller ikke (Opus' Slet havde id="slet"). Et spring til et andet afsnit, der
        // findes (eller til toppen), er et rent link.
        // R70 (Astra, maalt i model): som HTML-standardens «indicated part of the document»: foerst fragmentet som skrevet, saa
        // procent-afkodet (UTF-8, ugyldige bytes som U+FFFD), og foerst derefter «top».
        // R70 (Opus, maalt i Chrome): en hash-rute (`#/ordre/7`, `#!/ordre/7`) er en navigation i appen, ikke en pladsholder.
        {
          const frag = u.hash.slice(1);
          if (frag === '') return false;
          if (/^!?\/./.test(frag)) return true;   // R71 (Opus): `#/` og `#!/` alene er ikke en rute
          const find = (f) => (document.getElementById && document.getElementById(f)) ||
            Array.from(document.querySelectorAll('a[name]')).find((x) => x.getAttribute('name') === f) || null;
          let spring = find(frag), afkodet = frag;
          if (!spring) {
            const b = new TextEncoder().encode(frag), ud = [];
            for (let i = 0; i < b.length; i++) {
              const hex = i + 2 < b.length ? String.fromCharCode(b[i + 1], b[i + 2]) : '';
              if (b[i] === 37 && /^[0-9a-f]{2}$/i.test(hex)) { ud.push(parseInt(hex, 16)); i += 2; } else ud.push(b[i]);
            }
            // R71 (Astra): «UTF-8 decode without BOM» bevarer en indledende U+FEFF; TextDecoder fjerner den uden ignoreBOM.
            afkodet = new TextDecoder('utf-8', { ignoreBOM: true }).decode(new Uint8Array(ud));
            spring = find(afkodet);
          }
          if (!spring) return afkodet.toLowerCase() === 'top';
          return !inde(n, spring);
        }
        return true;
      };
      // R68 (Astra, maalt i model): kun det naeste lag blev undersoegt, saa <div role=button><span role=link><a href> skjulte
      // knappen. Nu gaas hele kaeden fra punktet op til maalet: den foerste handling, der ikke er et rent link, er daekningen.
      // Et rent link er en passiv beholders egen handling; for et klikbart maal er ogsaa det en anden kontrol.
      // R68 (Opus' r66-rollekort, maalt i Chrome): et <a> uden adresse blev en tid regnet for «inert» og sprunget over - men
      // en lytter sat med addEventListener kan ikke ses, og Slet koerte med ok:true. Et <a> uden adresse er derfor en handling.
      // R74 (Opus, maalt i Chrome): en span med role=button i en label, hvis egen klikhaandtering annullerer klikket, gav
      // ok:true og landed:true med boksen tom - R65/R66's «en rigtig mus afkrydser dér» holder kun, naar intet annullerer, og
      // det kan ikke ses foer klikket. I label-tilstand er en handling (alt klikbart: rolle, onclick, link uden adresse) derfor
      // ogsaa en daekning, i light DOM som i en komponent; labelens eget felt er det ikke.
      if (erLabel) {
        // R77 (Astra, maalt i model): soegningen standsede ved feltets egen boks og saa aldrig en onclick-handling uden om den. Feltets
        // egne knuder springes nu over, og soegningen fortsaetter op til labelen.
        for (let n = hit; n && n !== el; n = n.assignedSlot || n.parentNode || n.host) if (iLabelHandling(n) && !feltetSelv(n, el.control)) { indre = lukket(n); break; }
      } else {
        let fundet = null, link = null;
        // R70 (Astra, maalt i model): indhold, en slot viser, haenger i light DOM; dets vej gaar gennem slotten og knappen
        // omkring den i shadow root'en (den flade kaede), saa assignedSlot foelges foer parentNode.
        // R71 (Opus, maalt i Chrome): klikket paa en webkomponents vaert (ion-button, sl-button) gik via slotten
        // til vaertens EGEN knap og blev afvist som «en anden kontrol». En handling i maalets egen shadow root (eller dybere),
        // der fylder det meste af maalet, er maalets egen knap; en lille Slet inde i en kort-komponent er det ikke (R72: graensen
        // er overlap, ikke areal - se nedenfor).
        const iEgenSkygge = (k) => { for (let x = k, i = 0; x && i < 1000; x = x.parentNode || x.host, i++) if (x.host === el) return true; return false; };
        // R72 (Astra, maalt i model): arealet alene godtog en knap paa 10000 x 2 px over en vaert paa 200 x 100 (2 % overlap),
        // `break` sprang en Slet omkring den store kontrol over, og et stort skygge-link med # eller javascript: slap uden om
        // linkreglen. Nu er kun en kontrol, hvis overlap med maalet daekker mindst 90 % af maalet, maalets
        // egen (saadan tegner ion-button og sl-button deres knap; R73 Opus maalte Material Webs md-filled-button til 15-31 % (afhaengigt af teksten), saa den
        // afvises fortsat som en graense); kaeden gaas videre forbi den, saa en handling
        // omkring den stadig er en daekning.
        const daekker = (k) => {
          const a = k.getBoundingClientRect(), b = el.getBoundingClientRect();
          const bred = Math.min(a.right, b.right) - Math.max(a.left, b.left), hoej = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          return b.width * b.height > 0 && bred > 0 && hoej > 0 && bred * hoej >= 0.9 * b.width * b.height;
        };
        // R73 (Astra, maalt i model): labelreglen herunder saa kun et link, der var gemt - men et link i komponentens egen skygge,
        // der selv daekker komponenten, blev sprunget over foer det blev gemt, og et felt, en select, en video eller et
        // billedkort i labelen er slet ikke en HANDLING. Alle gav landed:true, mens boksen forblev tom. Det foerste interaktive
        // indhold (HTML-standardens liste) under punktet huskes derfor for sig, uanset om det selv er en handling.
        // R77: alle kandidater huskes, saa labelens check kan springe feltets egne over og finde en handling uden om dem.
        const interaktive = [];
        for (let n = hit; n && n !== el; n = n.assignedSlot || n.parentNode || n.host) {
          const handling = !!n.matches && n.matches(HANDLING) && !!lukket(n);
          // R72 (Opus, maalt i Chrome): en komponent, hvis hele flade er ET link i dens egen shadow root (sl-button med href),
          // er det link; en rigtig mus og 1.30.1 kører det. Knap eller link: det, der daekker komponenten, er komponenten.
          const egenStor = handling && iEgenSkygge(n) && daekker(n);
          // R72 (Opus, maalt i Chrome): en checkbox-komponents egen <label> (ion-checkbox, sl-checkbox) fritog et vilkaarslink
          // midt i labelteksten - linket aabnede, boksen blev ikke afkrydset, og svaret var ok:true. Interaktivt indhold mellem
          // punktet og komponentens egen label er en daekning (HTML: et klik paa interaktivt indhold i en label aktiverer ikke
          // feltet); labelens eget felt er det ikke.
          // R75 (Astra, maalt i model): et custom-felt (form-associated) har sin egen boks i sin skygge; den er feltet selv, ikke en
          // anden kontrol. Alt inde i labelens eget felt er derfor feltet.
          const fremmed = n.tagName === 'LABEL' ? interaktive.find((k) => !feltetSelv(k, n.control)) : null;
          if (egenStor && fremmed) { fundet = fremmed; break; }
          // R74 (Astra, maalt i model): en label i labelen (ugyldig HTML, men muligt) blev ikke husket, saa en stor indre label
          // med for= et andet felt aktiverede det med landed:true. En label er ogsaa interaktivt indhold; den huskes efter, at den
          // selv er proevet som komponentens label.
          // R75 (Astra, maalt i model): en stor rolle-span, onclick eller et link uden adresse inde i komponentens label blev fritaget
          // som komponentens egen og ikke husket, saa en annullerende handling gav landed:true med boksen tom. Som i label-tilstanden
          // (R74) huskes enhver handling ogsaa.
          if (iLabelHandling(n) && lukket(n)) interaktive.push(n);
          if (!handling || egenStor) continue;
          // R75 (Astra, maalt i model): komponentens eget felt (et native input med rolle eller onclick) under 90 % blev afvist som
          // «en anden kontrol», selv om komponentens egen label om det daekker komponenten. Er n feltet for en saadan label laengere
          // oppe i kaeden, er det komponentens eget felt.
          let egetFelt = false;
          for (let o = n.assignedSlot || n.parentNode || n.host, i = 0; o && o !== el && i < 1000; o = o.assignedSlot || o.parentNode || o.host, i++) {
            if (o.tagName === 'LABEL' && o.control && inde(n, o.control) && o.matches && o.matches(HANDLING) && iEgenSkygge(o) && daekker(o)) { egetFelt = true; break; }
          }
          if (egetFelt) continue;
          if (etLink(n)) { link = link || n; continue; }
          fundet = n; break;
        }
        indre = fundet || (klikbartMaal ? link : null);
      }
      // R75 (Astra, maalt i model): ogsaa et punkt i labelens eget custom-felts skygge (dets egen boks) er feltet, ikke en anden kontrol.
      if (indre && indre !== el && inde(indre, el)) {   // (feltets egne knuder er sprunget over i soegningen)
        // R73 (Opus, maalt i Chrome): noten naevnte BUTTON#button i en md-filled-buttons skygge, agenten klikkede `#button`, og det
        // ramte den foerste Material-knap paa siden (Annuller) med landed:true. En kontrol i en shadow root faar et flag, saa noten
        // ikke peger paa et id, som andre komponenter deler.
        const iSkygge = !!indre.getRootNode && indre.getRootNode() !== document;
        return { tag: indre.tagName, id: indre.id || null, text: (indre.textContent || '').trim().slice(0, 60), inside: true, ...(erLabel ? { label: true } : {}), ...(iSkygge ? { skygge: true } : {}) };
      }
      return null;
    }
    // R63 (Astra og Opus, maalt): undtagelserne fra R62 for en label uden for=, en pladsholder og tekst i et kort lod click og
    // fill ramme et FREMMED felt (en nyhedsbrevs-popup) og indpakningen om et deaktiveret link med ok:true. De er fjernet: de
    // tilfaelde afvises igen, sikkert og forklaret, og noten peger paa at klikke feltet eller kortet direkte.
    const SEMANTISK = 'label,button,a,summary,[role="button"],[role="link"],[role="menuitem"],[role="menuitemcheckbox"],' +
      '[role="menuitemradio"],[role="option"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"]';
    // R72 (Opus, maalt i Chrome): closest() saa ikke en checkbox-komponents label i shadow root'en, naar maalet var den slottede
    // labeltekst - aktiveringsklikket paa feltet blev stoppet som «daekning». Rammen findes i den flade kaede, som resten.
    let ramme = null;
    for (let n = el, i = 0; n && i < 1000; n = n.assignedSlot || n.parentNode || n.host, i++) {
      if (n.matches && n.matches(SEMANTISK + ',[onclick]')) { ramme = n; break; }
    }
    // R65 (Opus, maalt i Chrome): en delegerende beholder (en liste med EN onclick) blev hver raekkes «egen ramme», saa
    // naboraekken blev godtaget, og den forkerte raekke valgt med ok:true. En ramme, der kun er en onclick-beholder, godtager
    // derfor kun det, der ligger MELLEM maalet og den (en forfader til maalet), ikke en anden raekke; en aegte knap, et link,
    // en label eller en rolle godtager som foer alt inden i sig.
    const semantisk = !!ramme && !!ramme.matches && ramme.matches(SEMANTISK);
    // R68 (Astra, maalt i model): et felt med pointer-events:none i en div role=button fik knappens klik som «sin egen ramme»,
    // og svaret var landed:true, mens feltet intet fik. Er maalet selv en kontrol, er en ydre ramme en anden kontrol; rammen
    // gaelder kun tekst og ikoner inde i en knap, et link eller en label (feltets egen label haandteres for sig herunder).
    const elKontrol = !!el.matches && el.matches(CLICKABLE + ',input,select,textarea') && el.tagName !== 'LABEL';
    // R64 (Astra, maalt i model): et input oven paa teksten i et role=button-kort, og et link inde i en afkrydsnings label,
    // blev godtaget som maalets egen ramme. Rammen og labelen taeller kun, naar det der ligger oeverst, ikke selv er en
    // anden kontrol: klik paa et link i en label aktiverer ikke labelens kontrol (HTML-standarden).
    // R66 (Astra, maalt i model): et felt, hvis label rummer en span med role=button, blev afvist, naar punktet ramte spanen -
    // men en rigtig mus afkrydser feltet dér. Ligger punktet i feltets egen label, gaelder HTML-standardens regel, som for
    // en label, der selv er maalet.
    const iEgenLabel = Array.from(el.labels || []).some((l) => inde(hit, l)) || (!!ramme && ramme.tagName === 'LABEL');
    // R73 (Astra, maalt i model): rammen blev fundet i den flade kaede, men kontrollen under punktet stadig med closest(), som
    // ikke foelger en slot. Et ikon slottet ind i et andet link eller en anden knap i rammen blev derfor ikke set, og den
    // handling koerte. Kontrollen under punktet findes nu i samme flade kaede.
    // R74 (Opus, maalt i Chrome): i en label-ramme saa vaelgeren kun INTERAKTIV, saa en Slet med en rolle over teksten fik
    // klikket. En handling er ogsaa her en anden kontrol (se label-tilstanden ovenfor).
    let hitKontrol = null;
    // R77: i label-tilstand springes labelens eget felt og dets egen boks over, saa en handling uden om dem ses.
    // Er maalet selv et felt med en label om punktet, er det feltet, der springes over (R77, ogsaa naar rammen er dets boks).
    const labelFelt = (!!ramme && ramme.tagName === 'LABEL' && ramme.control) ||
      (Array.from(el.labels || []).some((l) => inde(hit, l)) ? el : null) || el.control || null;
    for (let n = hit, i = 0; n && i < 1000; n = n.assignedSlot || n.parentNode || n.host, i++) {
      if (iEgenLabel ? (iLabelHandling(n) && !feltetSelv(n, labelFelt)) : (!!n.matches && n.matches(CLICKABLE + ',input,select,textarea'))) { hitKontrol = lukket(n); break; }
    }
    // R77: en handling, der rummer labelens felt (og ikke er feltets egen boks - den er sprunget over), er en anden kontrol,
    // ogsaa naar den er en forfader til maalet; en knap om en tekst, der ikke rummer feltet, er stadig tekstens ramme.
    const omFeltet = !!hitKontrol && iEgenLabel && !!labelFelt && inde(labelFelt, hitKontrol) && hitKontrol.tagName !== 'LABEL';
    // R78 (Opus, maalt i Chrome): med feltet som maal var en handling om feltet i labelen selve rammen (hitKontrol === ramme), og den
    // blev godtaget, foer omFeltet blev proevet. En handling om labelens felt er en anden kontrol, ogsaa naar den er rammen.
    const egenKontrol = !omFeltet && (!hitKontrol || hitKontrol === ramme || inde(el, hitKontrol) || hitKontrol === el.control ||
      egenBoks(hitKontrol, el.control) ||
      Array.from(el.labels || []).includes(hitKontrol));
    const andenKontrol = !egenKontrol;
    if (ramme && (!elKontrol || ramme.tagName === 'LABEL') && inde(hit, ramme) && !andenKontrol && (semantisk || inde(el, hit))) return null;
    for (const l of Array.from(el.labels || [])) if (inde(hit, l) && !andenKontrol) return null;
    // R61 (Astra): en svaevende label med pointer-events:none over sit eget felt - musen rammer feltet, og det er netop
    // hvad et klik paa labelen goer. Labelens eget felt er ikke en daekning.
    if (el.control && inde(hit, el.control)) return null;
    return { tag: hit.tagName, id: hit.id || null, text: (hit.textContent || '').trim().slice(0, 60) };
  }

  const el = tekst != null ? findTekst() : queryDeep(document, sel);
  if (kunElement) return el;
  if (!el) return null;
  // R64: med `gem` foelger ogsaa daekningsreglen for netop dette element med, saa vagten i siden (armerMaalVagt) kan afgoere
  // i selve haendelsen, om den ramte maalet - ikke kun hvad der laa i punktet, da maalet blev fundet.
  if (gem) { window.__bmcpMaal = el; window.__bmcpMaalTjek = (px, py, knude) => (knude ? daekketVed(el, knude) : daekketAf(el, px, py)); }
  const txt = tekst != null ? { text: (el.textContent || '').trim().slice(0, 80) } : {};
  const rFoer = el.getBoundingClientRect();
  // R66 (Opus, maalt i Chrome): genmaalingen rullede maalet til midten igen, saa to maalinger var ens per konstruktion. En
  // genmaaling (ingenRul) maaler nu, hvor maalet staar, uden at flytte det.
  if (!ingenRul) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const rullet = r.top !== rFoer.top || r.left !== rFoer.left;
  // MAALT 21/8: et skjult element har rect 0x0 ved (0,0), saa midtpunktet blev (0,0)
  // og debuggerClick sendte et AEGTE museklik i sidens oeverste venstre hjoerne -
  // paa hvad der nu laa der (logo, menu, link) - og svarede ok:true. Det er ikke en
  // rapporteringsfejl men en handlingsfejl: vi klikker et andet sted end der blev bedt om.
  if (r.width <= 0 || r.height <= 0) {
    return { found: false, hidden: true, tag: el.tagName, ...txt, rect: { w: r.width, h: r.height } };
  }
  // MAALT i Chrome 9/10: et link brudt over to linjer har sit midtpunkt i hullet mellem linjerne, og klikket ramte afsnittet.
  // Et menneske klikker paa teksten, saa et element med flere linjebokse klikkes midt i den foerste.
  const bokse = el.getClientRects ? Array.from(el.getClientRects()).filter((b) => b.width > 0 && b.height > 0) : [];
  // R64 (Astra, maalt i model): ligger den foerste linjeboks under noget andet, klikkes den foerste linjeboks, hvis midtpunkt
  // rammer maalet selv. Ingen undtagelse: kun et punkt, der rammer linket eller noget inde i det, vaelges; ellers den foerste,
  // og daekningen meldes som foer.
  const boks = bokse.length > 1
    ? (bokse.find((b) => inde(dybtPunkt(b.x + b.width / 2, b.y + b.height / 2), el)) || bokse[0]) : r;
  const x = boks.x + boks.width / 2;
  const y = boks.y + boks.height / 2;
  const daekket = daekketAf(el, x, y);
  // #106: elementets boks, som den staar nu (efter rulningen), til omridset; den indgaar ikke i noget svar.
  const rekt = { x: r.left, y: r.top, w: r.width, h: r.height };
  return { x, y, tag: el.tagName, ...txt, found: true, rekt, ...(rullet ? { rullet: true } : {}), ...(daekket ? { covered: daekket } : {}) };
}

// Udtrykket der finder et element ud fra tekst (bruges af proever og som tekst til Runtime.evaluate).
function buildTextFinderJS(textPattern, tagFilter) {
  return `(${klikMaal})(null, ${JSON.stringify(textPattern)}, ${JSON.stringify(tagFilter || null)}, false, true)`;
}

// Svaret naar et andet element ligger over maalet: intet klikkes (R57).
function daekketSvar(selector, el, method) {
  const c = el.covered || {};
  const hvad = (c.tag || 'an element') + (c.id ? '#' + c.id : '');
  const svar = { ok: false, error: 'covered', ...(method ? { method } : {}), tag: el.tag, ...(el.text ? { text: el.text } : {}),
    covered_by: c, landed: false };
  // R61 (Opus): uden forklaring fik et maal uden for vinduet bare ok:false.
  if (c.outside) {
    svar.note = `The center of ${selector} is outside the visible part of the page, so the mouse cannot reach it there. Nothing was done.`;
    return svar;
  }
  if (c.inside) {
    svar.note = c.label
      ? `At the center of ${selector} lies ${hvad}, a different control inside it, so the mouse would click that, ` +
        'and a click on a control inside a label does not, or may not, activate the label\'s own field (its own click handler can cancel it). Nothing was done. Click the one you ' +
        'mean with its own selector (for a checkbox in the label, the checkbox itself).'
      : `At the center of ${selector} lies ${hvad}, a different control inside it, so the mouse would click that instead ` +
        'and run its action. Nothing was done. Click the one you mean with its own selector.';
    if (c.skygge) svar.note += ' It sits in a web component\'s own shadow root, so a selector for it (such as its id) can match the same ' +
      'part of another component on the page first; check what a selector matches before you click it.';
    return svar;
  }
  // R63: ingen musebevaegelse foer en afvisning (den aabnede menuer, der blev staaende). Noten siger, hvad der ligger der nu,
  // og hvad agenten selv kan goere.
  svar.note = `At the center of ${selector} lies ${hvad} right now - an element in front of it, or one around it when the ` +
    'target itself does not take clicks there (pointer-events, visibility, clipping, or a gap such as between the lines of a ' +
    'wrapped link) - so the mouse would reach that instead. Nothing was done. If an earlier mouse action opened it (a ' +
    'tooltip or a menu), move the mouse away with browser_hover on another element and try again. ' +
    'If a dialog or overlay is in front, act inside it or close it first with its own close or accept button ' +
    '(browser_dismiss_overlays knows some common banners). If that element is the one you mean - the field under a label or a ' +
    'placeholder, the card around a text, or a styled box over a hidden input - click it directly with its own selector.';
  return svar;
}

// R64: daekningen kom frem efter opslaget. Opdagede vagten det foer afsendelsen, blev intet sendt; ellers stoppede den
// haendelserne i siden, foer sidens egne lyttere saa dem.
function vagtSvar(selector, el, r) {
  const svar = daekketSvar(selector, { ...el, covered: r.blokeret });
  if (r.iFremmedRamme) {
    // R65 (Opus, maalt i Chrome): en fremmed iframe kom frem over maalet; trykket gik ind i den, og vagten i toppen saa intet.
    // R68 (Opus, maalt i Chrome): naaede trykket maalet, foer rammen kom, siger noten det - ikke «the press went into it».
    const c = r.blokeret || {};
    const hvad = (c.tag || 'a frame') + (c.id ? '#' + c.id : '');
    svar.landed = null;
    svar.maybe_landed = true;
    // R69 (Opus, maalt i Chrome): hover sender ingen tryk - dens note taler om musens bevaegelse.
    svar.note = r.hover
      ? `When the mouse moved onto ${selector}, ${hvad} - a frame - lay in front of it, and the mouse movement went into the frame; ` +
        'the page around it cannot see what happened there (a preview or menu may have opened). Check the state before trying again.'
      : r.trykNaaet
      ? `The press reached ${selector}, then ${hvad} - a frame - came in front of it, and the rest of the click went into the frame; ` +
        'the page around it cannot see what happened there. Check the state before trying again.'
      : `When the mouse pressed, ${hvad} - a frame - lay in front of ${selector}, ` +
        'and the press went into it; the page around it cannot see what happened there. Check the state before trying again.';
    return svar;
  }
  if (r.delvis) {
    // R65 (Astra): de foerste haendelser naaede maalet, foer noget kom foran - handlingen kan vaere delvist sket.
    const c = r.blokeret || {};
    svar.landed = null;
    svar.maybe_landed = true;
    svar.note = r.hover
      ? `The first mouse movement reached ${selector}, then ${(c.tag || 'an element') + (c.id ? '#' + c.id : '')} came in front of it, ` +
        'and the rest of the mouse movement was stopped at the window. The page may have reacted to the movement (a menu or preview may ' +
        'have opened): check the state before trying again.'
      : `The first mouse events reached ${selector}, then ${(c.tag || 'an element') + (c.id ? '#' + c.id : '')} came in ` +
      'front of it, and the rest of the presses and clicks were stopped at the window, so the action did not complete. The page may have reacted to ' +
      'the press: check the state before trying again.';
    return svar;
  }
  if (!r.foerSendt) {
    // R65 (Opus' r65-vindue.html, maalt i Chrome): en side, der selv lytter paa window, handlede, selv om vagten stoppede
    // haendelsen - saa svaret er uvist, ikke et nej.
    svar.landed = null;
    svar.maybe_landed = true;
    svar.note = svar.note.replace('Nothing was done.', 'The mouse events were sent, but stopped at the window before they ' +
      'reached any element of the page, so neither element got them - but a listener on the window itself may still have ' +
      'acted on them: check the state before trying again.');
  }
  return svar;
}

// R70 (Astra): vagten kunne ikke armeres i siden (fx midt i en indlaesning) - intet er sendt.
function ikkeArmeretSvar(selector, el) {
  return { ok: false, error: 'The click could not be checked in the page, so it was not sent: ' + selector, tag: el.tag, landed: false,
    note: 'The page could not be prepared to check that the mouse reaches the element (it may be loading or busy). Nothing was done; try again.' };
}

// R65 (Astra): maalet blev fundet, men siden fjernede det, foer musen kom - intet er sendt.
function vaekSvar(selector, el) {
  return { ok: false, error: 'Element not found: ' + selector, tag: el.tag, landed: false,
    note: 'The element was found, but the page removed it before the mouse got there. Nothing was done.' };
}

// R61 (Opus, maalt i Chrome): et tooltip, som vaerktoejets EGET hover havde aabnet, laa over naboknappen, og klikket blev
// afvist med «the mouse reaches that instead». En rigtig mus skjuler tooltippet, naar den flyttes. Er maalet daekket,
// flyttes musen derfor hen til det, og daekningen maales igen - kun i den aktive fane: i en baggrundsfane leverer Chrome
// ikke musen, og en bevaegelse der falder paa fristen, lander senere (maalt 19/9).
function parseSelector(selector) {
  // "button:text(Get started)" → { tag: 'button', text: 'Get started' }
  const tagTextMatch = selector.match(/^(\w+):text\((.+)\)$/);
  if (tagTextMatch) return { type: 'text', tag: tagTextMatch[1], text: tagTextMatch[2] };

  // "text=Submit" → { text: 'Submit' }
  if (selector.startsWith('text=')) return { type: 'text', tag: null, text: selector.slice(5) };

  // Standard CSS selector
  return { type: 'css', selector };
}

// MEASURED 2026-10-22 (login.yahoo.com; demo/invalid-selector): an agent wrote
// `input[name="appName"], input[placeholder="App name"], text=App name`. That is no CSS selector - the browser throws
// on it - and no text selector either, since text= is one only as the whole string. fill answered a bare null, click
// "Element not found" and wait waited out its timeout with found:false: three answers that send the agent looking for
// an element that is there. The page is asked whether the selector is valid only after a lookup came back empty, so
// a valid selector costs nothing extra.
// #85 review (30/10): the check runs in the extension's ISOLATED world through chrome.scripting, not through the
// debugger in the page's world. It needs no debugger, and the page cannot shape the message: in its own world a page
// that replaced querySelector could have made its own text the `detail` of our answer.
function selectorFejl(sel) {
  try { document.createDocumentFragment().querySelector(sel); return null; } catch (e) { return String((e && e.message) || e); }
}
async function ugyldigSelector(tabId, selector) {
  if (typeof selector !== 'string' || parseSelector(selector).type !== 'css') return null;
  try {
    const [r] = await indsproejt({ target: { tabId }, world: 'ISOLATED', func: selectorFejl, args: [selector] });
    return typeof r?.result === 'string' ? r.result : null;
  } catch {
    return null;   // the check itself failed: answer as before rather than guess
  }
}

function ugyldigSvar(selector, detalje) {
  const tekstDel = /(^|,)\s*text=|:text\(/.test(selector);
  return {
    ok: false, error: 'invalid-selector', selector, detail: detalje,
    note: tekstDel
      ? 'text= and tag:text(...) work only as the whole selector, not as one entry in a comma-separated list. ' +
        'Nothing was looked up. Try each alternative in its own call.'
      : 'This is not a valid CSS selector, so nothing on the page was looked up.',
  };
}

// The answer for a lookup that came back empty: invalid-selector when that is the reason, the caller's answer otherwise.
async function ikkeFundet(tabId, selector, svar = { ok: false, error: 'Element not found: ' + selector, sent: false }) {
  const fejl = await ugyldigSelector(tabId, selector);
  return fejl ? ugyldigSvar(selector, fejl) : svar;
}

// R64 (Opus' hop.html, maalt i Chrome 9/10): en header, der bliver position:fixed, naar siden rulles, flyttede alt 140 px op
// EFTER at maalet var maalt. Koden foer klikkede saa raekken nedenunder med ok:true; maalvagten afviser det sikkert. Er maalet
// blevet rullet frem, maales det derfor igen, til to maalinger med 100 ms imellem er ens (hoejst tre gange).
// R65 (Opus, maalt i Chrome): en fast pause paa 150 ms er ikke «staar stille» - et indsat element 200 ms efter rulningen kom
// efter maalingen. Nu ventes der paa to ens maalinger; flytter siden sig senere, afviser vagten.
async function resolveElement(tabId, selectorStr) {
  let r = await findElement(tabId, selectorStr);
  if (!r || !r.rullet) return r;
  for (let i = 0; i < 3; i++) {
    await new Promise((ok) => setTimeout(ok, 100));
    // R65 (Astra, maalt i model): her stod `|| foerst`. Var maalet forsvundet ved anden maaling, blev det gamle punkt
    // klikket - paa den knap, der nu laa der, med ok:true. Findes maalet ikke igen, findes det ikke.
    let igen = await findElement(tabId, selectorStr, true);
    // R67 (Opus, maalt i Chrome): et billede over maalet, der blev indlaest efter rulningen, skubbede det ud af vinduet, og
    // klikket blev afvist som «outside» - en rigtig bruger ruller bare til det. Er maalet uden for vinduet, rulles det frem igen.
    if (igen && igen.covered && igen.covered.outside) igen = await findElement(tabId, selectorStr);
    if (!igen) return null;
    const stille = igen.found && r.found && Math.abs(igen.x - r.x) <= 1 && Math.abs(igen.y - r.y) <= 1;
    r = igen;
    if (stille) break;
  }
  return r;
}

async function findElement(tabId, selectorStr, ingenRul = false) {
  const parsed = parseSelector(selectorStr);

  if (parsed.type === 'css') {
    // Standard CSS with shadow DOM traversal - try executeScript first, debugger fallback on CSP
    const scriptResult = await safeExecuteScript(tabId, klikMaal, [parsed.selector, null, null, true, false, ingenRul]);
    if (scriptResult.cspBlocked) {
      const result = await debuggerEval(tabId, `(${klikMaal})(${JSON.stringify(parsed.selector)}, null, null, true, false, ${!!ingenRul})`);
      return result ? { ...result, method: 'debugger' } : null;
    }
    return scriptResult.result;
  }

  // Text-based selector - always use debugger (more reliable, no CSP issues)
  const result = await debuggerEval(tabId,
    `(${klikMaal})(null, ${JSON.stringify(parsed.text)}, ${JSON.stringify(parsed.tag)}, true, false, ${!!ingenRul})`);
  return result ? { ...result, method: 'debugger' } : null;
}

// ── Offscreen Document Setup ───────────────────────────────────────────────

// MAALT 21/8: her stod kun `if (!await chrome.offscreen.hasDocument()) createDocument()`.
// Den spurgte om dokumentet FANDTES — aldrig om det SVAREDE. Et dokument hvis script
// aldrig blev indlaest (en CSP-afvisning raekker) taeller stadig som eksisterende, saa
// hjerteslaget hvert minut gjorde ingenting, for evigt. Udvidelsen saa levende ud i
// chrome://extensions, men havde ingen WebSocket og kunne ikke naas af noget — heller
// ikke af reload_extension, som netop kraever den forbindelse den mangler. Eneste vej
// ud var ↻ i haanden.
//
// Nu spoerges dokumentet om det er der. Svarer det ikke, erstattes det.
//
// R137 (maalt 19/10 paa en side med 50-200 navigationer i sekundet): under en lammet browsertraad kom ét svar for sent, og
// broen blev revet ned - med WebSocket-forbindelsen og de svar, der var paa vej. Broen erstattes derfor kun efter to mistede
// svar i traek: svarer den foerste ping ikke inden 1,5 s, sendes en til, og et svar paa en af dem inden for 1,5 s mere taeller.
// Et afslag (ingen modtager) er et svar: det er der ingen grund til at vente paa.
async function offscreenSvarer() {
  const ping = () => chrome.runtime.sendMessage({ type: 'bmcp_ping' });
  const frist = () => new Promise((_, afvis) => setTimeout(() => afvis(new Error('no answer')), 1500));
  try {
    const foerste = ping();
    foerste.catch(() => {});
    let svar;
    try {
      svar = await Promise.race([foerste, frist()]);
    } catch (e) {
      if (e?.message !== 'no answer') throw e;
      svar = await Promise.race([Promise.any([foerste, ping()]), frist()]);
    }
    if (svar?.ok !== true) return false;
    // "Svarer den?" er ikke nok — den skal ogsaa vaere den udgave vi koerer nu.
    // En bro fra en aeldre udgave svarer lige saa villigt, og saa blev den aldrig
    // udskiftet. Oplyser den ingen version, er den fra foer 1.27.1 og altsaa gammel.
    let vores = null;
    try { vores = chrome.runtime.getManifest().version; } catch {}
    if (!vores) return true;                       // kan vi ikke sammenligne, saa lad den vaere
    return svar.version === vores;
  } catch {
    return false;   // ingen modtager, eller den svarede ikke i tide
  }
}

// Genskabelsen er BEGRAENSET, og det er ikke pynt.
//
// "Svarer ikke" betyder ikke altid "doed". En AELDRE offscreen.js — fra foer
// ping-lytteren fandtes — svarer heller ikke, og Chrome kan servere den fra cache
// hen over en genindlaesning (maalt 21/8). Uden en graense ville hjerteslaget saa
// lukke og genskabe en fuldt fungerende bro hvert minut, for evigt, og rive
// WebSocket-forbindelsen ned hver gang. Kuren ville vaere vaerre end sygdommen.
//
// Derfor: hoejst tre forsoeg i traek. Er dokumentet aegte doedt, er ét nok. Er det
// bare gammelt, koster det tre korte afbrydelser og saa faar det fred et stykke tid.
//
// MAALT 22/8 — og det var en fejl i denne blok: graensen var PERMANENT. Naaede
// taelleren tre, blev der aldrig forsoegt igen, og taelleren nulstilles kun naar en
// ping lykkes — hvilket en doed bro pr. definition aldrig goer. Resultatet var en
// doed bro der laa doed for evigt, hvor symptomet for brugeren er "browser-mcp
// virker ikke", og hvor den eneste udvej var at genindlaese udvidelsen i haanden.
// Praecis den tilstand vaernet skulle forhindre.
//
// Rettelsen: graensen er nu tidsbestemt, ikke endelig. Efter tre forsoeg holder vi
// pause — og naar pausen er ovre, proever vi igen. En gammel-men-fungerende bro
// faar altsaa ro i pausen i stedet for at blive revet ned hvert minut, og en aegte
// doed bro er hoejst én pause fra at blive erstattet. Begge hensyn er i behold.
const MAX_OFFSCREEN_GENSKAB = 3;
const OFFSCREEN_PAUSE_MS = 10 * 60 * 1000;

// Et omraade paa mere end dette ville faa HVER brugers browser til at probe tusindvis af porte hvert andet sekund.
const PORTE_MAX_SPAEND = 200;
/** Laeser et alternativt portomraade fra chrome.storage.local. Ugyldigt = standarden (9876-9895) staar. */
async function portOmraadeFraLager() {
  try {
    const { bmcpPorte } = await chrome.storage.local.get({ bmcpPorte: null });
    const m = /^(\d{4,5})-(\d{4,5})$/.exec(String(bmcpPorte ?? ''));
    if (!m) return null;
    const fra = Number(m[1]), til = Number(m[2]);
    if (fra < 1024 || til > 65535 || til < fra || til - fra >= PORTE_MAX_SPAEND) return null;
    return fra + '-' + til;
  } catch { return null; }
}

// ⛔ MAALT 24/9 - fundet af Astra, bekraeftet her: broen kunne bygges af TRE kaldere paa
// samme tid - linjen oeverst i «Start», installations-haendelsen og hjerteslaget. Ingen af
// dem ventede paa de andre. Ved en ny installation fyrer de to foerste naesten samtidig, og
// installations-haendelsen LUKKER broen mens den anden er ved at bygge den. Luk-og-genbyg
// efterlader broen halvdoed: den findes, melder det rigtige spaend, og alle dens kald mod
// 127.0.0.1 haenger for evigt. Resultat: «Not connected» for evigt for en ny bruger.
//
// Nu bygges broen én ad gangen: et kald der kommer mens et andet er i gang, faar det samme
// loefte og venter paa det.
//
// ⛔ 26/9 (fuld review, maalt): to huller i den foerste udgave af koeen.
//  1. «Reconnect» og opdateringen LUKKEDE broen uden for koeen og sluttede sig derefter til en
//     igangvaerende opbygning. Var hjerteslaget midt i sit ping, fejlede pinget (dokumentet var
//     vaek), lukningen kastede, og hjerteslaget returnerede UDEN at bygge: ingen bro i op til 60 s.
//     Nu gaar «luk og byg igen» gennem SAMME koe (genbygOffscreen) og venter paa det der er i gang.
//  2. ⛔ INGEN FRIST (26/9, Astra maalte det): en foerste udgave gav hvert led en frist paa 20 s. Men
//     en frist stopper ikke arbejdet - den frigiver kun koeen. Et udloebet led kunne vaagne efter et
//     await og lukke den NYE, levende bro; og fristen talte mens leddet stod i koe, saa en
//     genopbygning fik ned til ét sekunds arbejdstid. Et haengende led blokerer derfor baade
//     hjerteslag og «Reconnect», og genopretning er IKKE garanteret: en tilkoblet debugger holder
//     servicearbejderen i live (Chrome 118+), saa den genstarter ikke af sig selv. Udvejen er at
//     genindlaese udvidelsen - det staar i CHANGELOG som kendt begraensning (Astra 26/9).
let offscreenIGang = null;

function iOffscreenKoe(arbejde) {
  const forrige = offscreenIGang;
  const ledet = (async () => {
    if (forrige) { try { await forrige; } catch { /* det forrige led fejlede - vi arbejder alligevel */ } }
    return arbejde();
  })().finally(() => {
    if (offscreenIGang === ledet) offscreenIGang = null;
  });
  offscreenIGang = ledet;
  return ledet;
}

function ensureOffscreen() {
  return offscreenIGang || iOffscreenKoe(ensureOffscreenIndre);
}

// Luk den gamle bro og byg en frisk - i koeen, efter det der allerede er i gang.
function genbygOffscreen() {
  return iOffscreenKoe(async () => {
    try {
      // R139 (Astra): erstattet er broen foerst, naar lukningen er lykkedes - en afvist lukning efterlader en levende bro.
      if (await chrome.offscreen.hasDocument()) { await chrome.offscreen.closeDocument(); broenErstattes(); }
    } catch (e) {
      console.warn('[BG] kunne ikke lukke broen foer genopbygning:', e?.message || e);
      // R141 (Opus H3): lukkede Chrome dokumentet, men kastede bagefter, er broen alligevel erstattet.
      if (await broenErVaek()) broenErstattes();
    }
    await ensureOffscreenIndre();
  });
}

// ── Installationens identitet (1.31, #58) ─────────────────────────────────────
// Chrome Web Store-udvidelsen har samme id i alle profiler, saa serveren kunne ikke se HVILKEN profil en forbindelse kom
// fra. Hver installation (én pr. Chrome-profil) faar derfor:
//   instance - 16 tilfaeldige hex-tegn, lavet ÉN gang og gemt i chrome.storage.local (ikke sync: hver profil sin egen).
//              Den laves her, FOER offscreen-dokumentet, og foelger med i dokumentets adresse (&i=): et offscreen-dokument
//              har kun chrome.runtime og kan ikke selv laese lageret (R106 - samme fejl som 1.30.0's parring maalte).
//   profile  - brugerens betegnelse fra popuppen, ^[A-Za-z0-9._-]{1,32}$ eller null (&p=). Den er et VALG, ikke en noegle:
//              hilsenen er usigneret, og et andet program paa maskinen kan paastaa samme betegnelse (README).
const PROFIL_MOENSTER = /^[A-Za-z0-9._-]{1,32}$/;
const INSTANS_MOENSTER = /^[0-9a-f]{16}$/;

function rensProfil(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  return PROFIL_MOENSTER.test(t) ? t : null;
}

// Samtidige kald deler ét opslag, saa to kaldere aldrig laver hver sit id.
let identitetIGang = null;
function installationsIdentitet() {
  if (!identitetIGang) {
    identitetIGang = (async () => {
      const { bmcpInstans = null, bmcpProfil = null } = await chrome.storage.local.get({ bmcpInstans: null, bmcpProfil: null });
      let instans = INSTANS_MOENSTER.test(String(bmcpInstans ?? '')) ? bmcpInstans : null;
      if (!instans) {
        const b = new Uint8Array(8);
        crypto.getRandomValues(b);
        instans = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
        await chrome.storage.local.set({ bmcpInstans: instans });
      }
      return { instans, profil: rensProfil(bmcpProfil) };
    })().finally(() => { identitetIGang = null; });
  }
  return identitetIGang;
}

// Omdoebning fra popuppen: gem betegnelsen, og send den til offscreen-dokumentet, som sender en ny hilsen paa alle aabne
// forbindelser. Dokumentet genskabes IKKE - det ville afbryde alle chats' igangvaerende kald (R107). Er en opbygning af
// broen i gang, ventes den ud foerst (ensureOffscreen slutter sig til den), saa beskeden ikke kommer foer dokumentet lytter;
// et dokument, der bygges bagefter, laeser den nye betegnelse fra lageret.
async function saetProfil(raa) {
  const t = typeof raa === 'string' ? raa.trim() : '';
  if (t && !PROFIL_MOENSTER.test(t)) return { ok: false, error: 'profile-invalid' };
  const profil = t || null;
  await chrome.storage.local.set({ bmcpProfil: profil });
  try { await ensureOffscreen(); } catch (e) { console.warn('[BG] broen kunne ikke bygges efter omdoebning:', e?.message || e); }
  try { await chrome.runtime.sendMessage({ type: 'bmcp_profil', profile: profil }); } catch { /* intet dokument lytter */ }
  const { instans } = await installationsIdentitet();
  return { ok: true, profile: profil, instance: instans };
}

async function ensureOffscreenIndre() {
  const findes = await chrome.offscreen.hasDocument();

  if (findes) {
    if (await offscreenSvarer()) {
      await chrome.storage.local.set({ offscreenGenskabt: 0 });   // levende — nulstil
      return;
    }
    // Taelleren skal ligge i storage, ikke i en modul-variabel: service-workeren
    // genstartes hele tiden, og en variabel ville nulstilles ved hver genstart —
    // altsaa ingen graense i praksis.
    let { offscreenGenskabt = 0 } =
      await chrome.storage.local.get({ offscreenGenskabt: 0, offscreenPauseTil: 0 });
    const { offscreenPauseTil = 0 } =
      await chrome.storage.local.get({ offscreenPauseTil: 0 });

    const nu = Date.now();
    if (offscreenPauseTil > nu) return;            // midt i pausen — lad broen vaere

    if (offscreenPauseTil > 0) {
      // Pausen er udloebet. Taelleren SKAL nulstilles her, foer graensen tjekkes —
      // ellers rammer vi graensen igen med det samme, saetter endnu en pause, og
      // graensen er i praksis permanent alligevel, bare med et ekstra skridt.
      // (Maalt 22/8: det var praecis den fejl den foerste udgave af rettelsen havde.
      // Testen "naar pausen er ovre, proeves der igen" fangede den.)
      offscreenGenskabt = 0;
      await chrome.storage.local.set({ offscreenGenskabt: 0, offscreenPauseTil: 0 });
    }

    if (offscreenGenskabt >= MAX_OFFSCREEN_GENSKAB) {
      // Pause i stedet for at give op. Taelleren nulstilles samtidig, saa naeste
      // runde faar sine egne tre forsoeg — ellers ville graensen vaere permanent
      // alligevel, bare med et ekstra skridt.
      console.warn(`[BG] offscreen-dokumentet svarer stadig ikke efter ${MAX_OFFSCREEN_GENSKAB} ` +
        `attempts - pausing for ${OFFSCREEN_PAUSE_MS / 60000} min, then trying again. ` +
        'In a hurry: chrome://extensions → toggle the extension off and on.');
      await chrome.storage.local.set({ offscreenGenskabt: 0, offscreenPauseTil: nu + OFFSCREEN_PAUSE_MS });
      return;
    }
    console.warn(`[BG] offscreen-dokumentet svarer ikke — erstatter det (forsoeg ${offscreenGenskabt + 1}/${MAX_OFFSCREEN_GENSKAB})`);
    await chrome.storage.local.set({ offscreenGenskabt: offscreenGenskabt + 1 });
    try { await chrome.offscreen.closeDocument(); } catch (e) {
      console.warn('[BG] kunne ikke lukke det doede dokument:', e?.message || e);
      // R141 (Opus H3): lukkede Chrome dokumentet, men kastede bagefter, gaelder det som lukket; ellers proeves igen senere.
      if (!(await broenErVaek())) return;          // proev igen ved naeste hjerteslag
    }
    // R138/R139: lukket - det gamle dokuments forbindelser er lukkede, ogsaa hvis det ikke naaede at sige det selv.
    broenErstattes();
  }
  // R144 (Astra, model): fandt hjerteslaget INGEN bro, og bekræfter begge kilder, at den er vaek, er den forrige bro erstattet - ogsaa
  // naar en tidligere lukning efterlod den umarkeret (H3 med en kontekstliste, der endnu viste den).
  if (!findes && broensDokument !== null && await broenErVaek()) broenErstattes();

  // Versionen foelger med i URL'en. Et offscreen-dokument har IKKE
  // chrome.runtime.getManifest() — kaldet kaster "is not a function", saa dokumentet
  // kunne aldrig oplyse sin version, `offscreenSvarer()` sammenlignede null mod vores
  // og fik altid falsk, og broen blev revet ned tre gange hvert tiende minut for evigt.
  // (Symptomet var "Offscreen document closed before fully loading" — nedrivningen
  // ramte dokumentet mens det stadig startede op.)
  // URL'en er baaret af dokumentet selv: et dokument oprettet af en aeldre udgave
  // baerer den aeldre version, hvilket er praecis den skelnen tjekket skal bruge.
  let minVersion = '';
  try { minVersion = chrome.runtime.getManifest().version; } catch {}
  // Portomraadet foelger samme vej som versionen. MAALT 12/9 af Astra: serveren sender kun til den NYESTE forbundne
  // udvidelse, saa en testbrowser paa de samme porte bliver "nyeste" for hver eneste koerende chats server. Et
  // omraade i chrome.storage.local lader én profil koere isoleret - og fordi det er en VAERDI og ikke en kodeaendring,
  // er repoets filer byte-identiske, og udgivelsens kode-aftryk er uroert. (Mit foerste forslag, at flytte portene
  // til manifestet, ville have fjernet dem fra aftrykket - Astra maalte at de ligger i offscreen.js, som hashes.)
  const porteParam = await portOmraadeFraLager();
  // 1.31 (#58): installationens id og betegnelse (se installationsIdentitet). Kan lageret ikke laeses, sendes ingen - saa
  // hilser broen som en udvidelse fra foer 1.31, i stedet for at broen ikke bygges.
  let ident = null;
  try { ident = await installationsIdentitet(); } catch (e) { console.warn('[BG] installationens id kunne ikke laeses:', e?.message || e); }
  const identParam = (ident ? '&i=' + ident.instans : '') + (ident && ident.profil ? '&p=' + encodeURIComponent(ident.profil) : '');
  const forespoergsel = [minVersion ? 'v=' + encodeURIComponent(minVersion) : '', porteParam ? 'porte=' + porteParam : '']
    .filter(Boolean).join('&') + identParam;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html' + (forespoergsel ? '?' + forespoergsel.replace(/^&/, '') : ''),
    reasons: ['WORKERS'],
    justification: 'Maintain persistent WebSocket connection to local MCP server',
  });
}

// ── Action Logging ─────────────────────────────────────────────────────────

// 1.31.0: select_frame koerer ogsaa agentens JavaScript (R129-ASTRA D40) og fremhaeves som execute_script.
const SENSITIVE = new Set(['get_cookies', 'get_local_storage', 'execute_script', 'select_frame', 'extract_token', 'secret_to_keychain']);

// MAALT 11/9 (Astra, efterproevet): her stod `params: JSON.stringify(params).slice(0, 200)`.
// De foerste 200 tegn af ALLE parametre — ogsaa vaerdien til fill (adgangskoder), cookie-
// vaerdier og adresser med login-tokens — laa i klartekst i chrome.storage.local. Popuppen
// viser kun tid, vaerktoej og session, saa parametrene tjente intet. De gemmes ikke laengere,
// og poster gemt af aeldre udgaver renses ved opdatering (rensHandlingslog i onInstalled).
// #106 (1.36): loggens skrivninger koeres efter hinanden. logEtiket skriver ind i en post, der allerede staar, og to samtidige
// laes-og-skriv kunne ellers tabe hinandens poster. Hver post faar sin egen tid (et millisekund senere end den forrige, hvis to
// kald kommer i samme millisekund), saa etiketten finder netop sit kalds post. logAction svarer med den tid.
let logKoe = Promise.resolve();
let sidsteLogTid = 0;
function iLogKoe(fn) {
  const p = logKoe.then(fn);
  logKoe = p.catch(() => {});
  return p;
}

async function logAction(port, method) {
  const category = SENSITIVE.has(method) ? 'sensitive' : 'safe';
  const session = sessions.get(port);
  sidsteLogTid = Math.max(Date.now(), sidsteLogTid + 1);
  const entry = {
    time: sidsteLogTid,
    method,
    category,
    session: session?.label || `Port ${port}`,
    color: session?.color || 'grey',
  };
  await iLogKoe(async () => {
    try {
      const { actionLog = [] } = await chrome.storage.local.get({ actionLog: [] });
      // MAALT 11/9 af Astra (e2e-review): et logAction der koerte samtidig med rensHandlingslog i onInstalled, havde laest den
      // gamle log foer oprydningen skrev - og skrev saa den gamle adgangskode tilbage. Hver skrivning renser derfor selv.
      const renset = (Array.isArray(actionLog) ? actionLog : []).filter(Boolean).map(({ params, ...resten }) => resten);
      renset.unshift(entry);
      if (renset.length > 50) renset.length = 50;
      await chrome.storage.local.set({ actionLog: renset });
    } catch (e) {
      console.warn('[BG] handlingslog kunne ikke skrives:', e?.message || e);
    }
  });
  return entry.time;
}

// #106 (1.36): designets trin-log - popuppens log faar maalets synlige navn (fx en knaps tekst, hoejst seks ord), naar kontakten
// «Show what the agent touches» er slaaet til. omridsVis finder det; her skrives det ind i kaldets egen post, naar kaldet er slut.
// Aldrig det, der er skrevet i et felt, og intet for et kodeordsfelt (omridsMaal). Kaster aldrig.
async function logEtiket(kald) {
  try {
    if (!kald || typeof kald.etiket !== 'string' || !kald.etiket || !kald.logTid) return;
    const tid = await kald.logTid;
    if (typeof tid !== 'number') return;
    const etiket = kald.etiket;
    await iLogKoe(async () => {
      const { actionLog = [] } = await chrome.storage.local.get({ actionLog: [] });
      if (!Array.isArray(actionLog)) return;
      const post = actionLog.find((x) => x && x.time === tid);
      if (!post || typeof post.label === 'string') return;   // posten er ryddet vaek, eller har allerede sit navn
      post.label = etiket;
      await chrome.storage.local.set({ actionLog: actionLog.filter(Boolean).map(({ params, ...resten }) => resten) });
    });
  } catch {
    /* loggen fejler aldrig vaerktoejet */
  }
}

async function rensHandlingslog() {
  try {
    const { actionLog } = await chrome.storage.local.get({ actionLog: [] });
    if (!Array.isArray(actionLog) || !actionLog.some((p) => p && 'params' in p)) return;
    await chrome.storage.local.set({ actionLog: actionLog.map(({ params, ...resten }) => resten) });
  } catch (e) {
    console.warn('[BG] gammel handlingslog kunne ikke renses:', e?.message || e);
  }
}

// ── #106 «Show what the agent touches» (1.36) ──────────────────────────────────────────────────────────────────────────────
// Designet, vi skrev i issuen 7/12-2026: lige foer et vaerktoej handler paa et element i siden (klik, dobbeltklik, hoejreklik, hover,
// fill, select, dato, upload og drop af en fil), faar elementet et omrids i sessionens gruppefarve; browser_click_xy fremhaever
// elementet under punktet. Chrome tegner det selv i sit inspektionslag (Overlay, det lag DevTools fremhaever med) gennem den
// debugger-forbindelse, vaerktoejerne allerede har. Det er ikke en del af siden: siden kan hverken laese det, style det, daekke det
// eller se det med en MutationObserver, og layoutet aendres ikke. OPSLAGET af elementet (css-vejen og rekt-vejens funktion) koerer
// derimod i sidens verden: en side, der overskriver querySelector eller getBoundingClientRect, kan styre, HVAD der fremhaeves - eller
// at intet goer - men aldrig handlingen, som slaar sit maal op selv (review 10/12, KAN-2). Handlingslogens etiket maales i udvidelsens
// egen verden (omridsMaal). Det staar, mens handlingen koerer, og fjernes, naar trinnet
// slutter (omridsSkjul i onMessage): normalt foer svaret gaar til agenten; aabner trinnet en dialog, svarer Chrome foerst paa
// fjernelsen, naar dialogen er besvaret.
// Chrome faar en NODE (Overlay.highlightNode), ikke et rektangel: highlightRect tager enhedspixels, saa omridset stod dobbelt saa
// langt nede og til hoejre ved devicePixelRatio 2 (en Retina-Mac) og tre gange ved telefonvisningen (#132) - MAALT 10/12 i Chrome
// for Testing 153. highlightNode lander rigtigt ved begge dele og foelger elementet, naar siden ruller.
// Kontakten staar i popuppen og i chrome.storage.local (bmcpOmrids = { paa, pause }), saa den holder over navigation, faneskift og
// genstart. Standard: slaaet fra, ingen pause - det, vi skrev, vi ville goere, hvis brugeren ikke svarede (GODKENDELSE-BMCP-0612).
// Det, designet ikke afgoer, er valgt, saa siden intet ekstra ser, og handlingen ikke kan blive vaesentligt langsommere:
//  - omridset tilslutter kun selv debuggeren i de vaerktoejer, der alligevel tilslutter lige efter (maal.tilslut): den foerste
//    handling paa en fane faar ogsaa sit omrids. Omridset proever ÉN gang, uden gentagelser: kan fanen ikke tilsluttes, proever
//    vaerktoejet selv bagefter, og det koster ikke handlingen et ekstra helt forsoeg (KAN-3). I de andre tegnes intet paa en fane
//    uden forbindelse. Hver kommando gaar forbi vagten mod udvidelsens egne sider;
//  - mens fanen optages (#133), tegnes intet: optagelsens billeder er de samme som uden omridset;
//  - er omridset ikke tegnet inden for OMRIDS.tegnMs, venter handlingen ikke laengere paa det, og pausen springes over. Tegningen
//    afbrydes ikke: kommer den senere, ses den under handlingen og fjernes ved trinnets slutning (S5). En fejl i tegningen fejler
//    aldrig vaerktoejet, og fjernelsen venter hoejst OMRIDS.skjulMs;
//  - Chrome kan ikke pege paa elementet (et skjult filfelt eller en skjult select har ingen boks, noget daekker punktet): intet
//    tegnes, ingen pause;
//  - ligger elementet uden for vinduet (css-vejen: et felt under folden, som vaerktoejet ruller frem bagefter), tegnes det, men pausen
//    springes over - der er intet at se, foer handlingen ruller det frem (S1);
//  - pausen tages ikke paa en fane, ingen kan se (en baggrundsfane, et minimeret vindue); omridset tegnes alligevel.
const OMRIDS_NOEGLE = 'bmcpOmrids';
const OMRIDS_PAUSER = [0, 300, 1000];   // popuppens tre valg: ingen pause, 0,3 s og 1 s
const OMRIDS = { tegnMs: 250, skjulMs: 250, cdpMs: 1000 };   // i ét objekt, saa proeverne kan korte tiderne ned
const OMRIDS_GRUPPE = 'bmcp-omrids';   // Runtime-objektgruppen; slippes efter hvert opslag, ogsaa naar intet blev tegnet (KAN-1)
// Chromes egne fanegruppefarver (lyst tema), under de navne chrome.tabGroups bruger.
const OMRIDS_FARVER = {
  grey: [95, 99, 104], blue: [26, 115, 232], red: [217, 48, 37], yellow: [249, 171, 0], green: [24, 128, 56],
  pink: [208, 24, 132], purple: [161, 66, 244], cyan: [0, 123, 131], orange: [250, 144, 62],
};
// Fyld, polstring og kant i sessionens farve; lav alfa, saa elementet kan laeses gennem fremhaevningen (set paa hvid og moerk baggrund).
function omridsUdseende([r, g, b]) {
  return {
    showInfo: false,
    contentColor: { r, g, b, a: 0.18 },
    paddingColor: { r, g, b, a: 0.1 },
    borderColor: { r, g, b, a: 0.35 },
  };
}

// null = intet tegnes: kontakten er slaaet fra, «Stop all agents» staar, eller lageret kan ikke laeses.
async function omridsIndstilling() {
  if (pausetNu) return null;
  try {
    const r = await chrome.storage.local.get({ [OMRIDS_NOEGLE]: null, [PAUSE_NOEGLE]: null });
    const p = r && r[PAUSE_NOEGLE];
    if (p && typeof p.siden === 'number') return null;
    const v = r && r[OMRIDS_NOEGLE];
    if (!v || v.paa !== true) return null;
    return { pause: OMRIDS_PAUSER.includes(v.pause) ? v.pause : 0 };
  } catch {
    return null;
  }
}

// Koerer i SIDENS verden som en funktion paa noden, Chrome fandt i et punkt (Runtime.callFunctionOn; this = noden, der kan vaere en
// tekstnode): gaar op til det foerste element, hvis boks passer med den maalte (rekt, CSS-pixels) inden for 2 px paa alle fire sider,
// og giver det tilbage som en reference. Passer intet, ligger noget andet i punktet end det maalte, og intet tegnes. Op gennem en
// shadow root til vaerten og ud af en iframe fra samme oprindelse til iframe-elementet (en fremmed iframe giver frameElement null: der
// stopper den). Selvstaendig, fordi funktionen sendes som tekst, og den aendrer intet i siden.
function omridsForfader(rekt) {
  let n = this;   // en tekstnode springes over i loekken (nodeType 3), saa ogsaa tekst direkte i en shadow root naar vaerten
  for (let i = 0; n && i < 64; i++) {
    if (n.nodeType === 1 && typeof n.getBoundingClientRect === 'function') {
      const r = n.getBoundingClientRect();
      if (Math.abs(r.left - rekt.x) <= 2 && Math.abs(r.top - rekt.y) <= 2
        && Math.abs(r.right - (rekt.x + rekt.w)) <= 2 && Math.abs(r.bottom - (rekt.y + rekt.h)) <= 2) return n;
    }
    const op = n.parentNode;
    n = n.parentElement || (op && op.host)   // op gennem en shadow root til dens vaert
      || (op && op.nodeType === 9 && op.defaultView ? op.defaultView.frameElement : null) || null;   // ud af en iframe
  }
  return undefined;
}

// ETIKETTEN til handlingsloggen (#106, privatlivssiden linje 37). Koerer i udvidelsens ISOLATED-verden (chrome.scripting): siden ser den
// ikke koere, og den aendrer intet i siden - den ruller ikke. Selvstaendig, fordi chrome.scripting sender den som tekst. Elementet findes
// ved CSS-vaelgeren eller ved punktet (det element, et klik paa punktet rammer). Ud kommer boksen og etiketten til loggen: elementets synlige navn - aria-label, en knaps tekst, et felts
// label eller pladsholder - hoejst seks ord og 40 tegn. Aldrig det, der staar i et felt (value, et tekstfelts eller en redigerbar
// flades tekst, et valgt punkt - heller ikke i en liste bygget af andre elementer, role=combobox), intet for et kodeordsfelt eller dets
// label, og intet for et stykke broedtekst: et element, der hverken er en knap, et link eller et felt, giver kun sin tekst, naar den er kort.
function omridsMaal(css, punkt) {
  let el = null;
  try { el = css != null ? document.querySelector(css) : document.elementFromPoint(punkt.x, punkt.y); } catch (e) { return null; }
  if (!el || typeof el.getBoundingClientRect !== 'function') return null;
  const r = el.getBoundingClientRect();
  let etiket = null;
  try {
    const kort = (s) => {
      const hel = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
      if (!hel) return null;
      let ud = hel.split(' ').slice(0, 6).join(' ');
      if (ud.length > 40) ud = ud.slice(0, 40).trim();
      return ud.length < hel.length ? ud + '\u2026' : ud;
    };
    const kodeord = (x) => !!x && x.tagName === 'INPUT' && String(x.type).toLowerCase() === 'password';
    // Tekstnoderne, uden felters indhold: et tekstfelts tekst, et selects punkter og en redigerbar flade springes over.
    const tekst = (rod) => {
      const dele = [];
      const gaa = document.createTreeWalker(rod, NodeFilter.SHOW_TEXT);
      let n; let i = 0;
      while ((n = gaa.nextNode()) && i++ < 200) {
        const p = n.parentElement;
        if (!p || p.isContentEditable || p.closest('script,style,noscript,template,textarea,select,[aria-hidden="true"]')) continue;
        dele.push(n.nodeValue);
        if (dele.join(' ').length > 120) break;
      }
      return dele.join(' ');
    };
    const kendt = el.closest('a,button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="menuitem"],[role="option"],'
      + '[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],[role="combobox"]');
    const m = kendt || el;
    const liste = m.getAttribute('role') === 'combobox';   // its text is what is chosen in it
    const helt = (s) => { const k = kort(s); return !kendt && k && k.endsWith('\u2026') ? null : k; };
    const tag = m.tagName;
    const type = tag === 'INPUT' ? String(m.type).toLowerCase() : '';
    const felt = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (!kodeord(m) && !(tag === 'LABEL' && kodeord(m.control)) && tag !== 'IFRAME') {
      const billede = m.querySelector && m.querySelector('img[alt]');
      etiket = kort(m.getAttribute('aria-label'))
        || (['submit', 'button', 'reset'].includes(type) ? kort(m.value) : null)   // knappens egen tekst, ikke noget skrevet
        || (type === 'image' ? kort(m.getAttribute('alt')) : null)
        || (felt ? kort(m.labels && m.labels[0] ? tekst(m.labels[0]) : '') || kort(m.getAttribute('placeholder'))
          : m.isContentEditable ? null
          : (liste ? null : helt(tekst(m))) || kort(m.getAttribute('title')) || (liste ? null : kort(billede && billede.getAttribute('alt'))));
    }
  } catch (e) {
    etiket = null;
  }
  return { rekt: { x: r.left, y: r.top, w: r.width, h: r.height }, etiket };
}
async function omridsFind(tabId, { css = null, punkt = null } = {}) {
  const [r] = await indsproejt({ target: { tabId }, world: 'ISOLATED', func: omridsMaal, args: [css, punkt] });
  return (r && r.result) || null;
}

// Koerer i sidens verden (Runtime.evaluate) og giver elementet tilbage som en reference - kun naar det har en boks: et skjult filfelt,
// en skjult select bag Select2/Chosen eller et skjult datofelt (display:none) giver null, saa intet tegnes, og pausen ikke tages, mens
// intet kan ses (review 10/12, SKAL-2; Chrome kvitterer for highlightNode paa en node uden boks uden at tegne noget). Selvstaendig,
// fordi den sendes som tekst; en ugyldig selector giver null, ikke en fejl. Den aendrer intet i siden og ruller ikke.
function omridsCss(selector) {
  try {
    const el = document.querySelector(selector);
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? el : null;
  } catch (e) { return null; }
}
// Koerer i sidens verden som en funktion paa elementet fra omridsCss (this): true, naar boksen ligger helt uden for vinduet (et felt
// under folden). Saa tegnes omridset, men pausen springes over: fill og de andre css-vaerktoejer ruller foerst feltet frem bagefter (S1).
function omridsUdenfor() {
  const r = this.getBoundingClientRect();
  return r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth;
}
// Punktet, Chrome spoerges i: click_xy's punkt, ellers vaerktoejets klikpunkt (klik), ellers boksens midte. Et link brudt over to
// linjer klikkes i foerste linjes boks; boksens midte ligger i hullet mellem linjerne og ville ramme afsnittet (review 10/12, KAN-4).
function omridsPunkt(maal) {
  if (maal.punkt) return maal.punkt;
  if (maal.klik && typeof maal.klik.x === 'number' && typeof maal.klik.y === 'number') return maal.klik;
  return maal.rekt ? { x: maal.rekt.x + maal.rekt.w / 2, y: maal.rekt.y + maal.rekt.h / 2 } : null;
}

// Finder det, Chrome skal fremhaeve: { backendNodeId } | { objectId, udenfor? }, eller null, naar Chrome ikke kan pege paa det.
// Opslaget aendrer intet i siden. Fejl i opslaget er «ikke fundet»: der er ikke sendt noget til Chrome, der tegner.
async function omridsNode(send, maal) {
  try {
    if (maal.css != null) {
      // IKKE DOM.getDocument: det kasserer alle nodeId'er, Chrome har givet foer (MAALT 10/12 09.34 i Chrome for Testing,
      // b106v2/probe-nodeid.mjs: DOM.focus med et nodeId fra foer et nyt getDocument svarer «Could not find node with given id»).
      // fill og upload_file slaar selv feltet op med getDocument/querySelector og bruger nodeId'et bagefter; en sen tegning ind
      // imellem ville faa deres eget kald til at fejle. En reference fra Runtime.evaluate roerer ingen nodeId'er.
      const svar = await send('Runtime.evaluate', {
        expression: `(${omridsCss})(${JSON.stringify(String(maal.css))})`,
        objectGroup: OMRIDS_GRUPPE, returnByValue: false, silent: true,
      });
      const r = svar && !svar.exceptionDetails && svar.result;
      if (!(r && r.subtype === 'node' && r.objectId)) return null;
      // Uden for vinduet? Et fejlet svar er «inde»: saa tages pausen, som brugeren har bedt om.
      const ude = await send('Runtime.callFunctionOn', {
        objectId: r.objectId, functionDeclaration: String(omridsUdenfor), returnByValue: true, silent: true,
      }).catch(() => null);
      return { objectId: r.objectId, udenfor: !!(ude && !ude.exceptionDetails && ude.result && ude.result.value === true) };
    }
    const p = omridsPunkt(maal);
    if (!p) return null;
    // Punktet er i vinduets CSS-pixels (getBoundingClientRect, click_xy), men DOM.getNodeForLocation tager DOKUMENTETS: Chrome
    // traekker selv rulningen fra (DocumentToFrame). MAALT 10/12 12.29 i Chrome for Testing (b106v2/probe-tegning.mjs): punktet midt
    // paa et element, der var rullet 747 px ned, svarede «No node found at given location», og intet blev tegnet - paa enhver rullet
    // side. Rulningen laeses i Chrome (cssLayoutViewport, CSS-pixels), ikke sidens scrollX/scrollY, som siden selv kan aendre. Kan den
    // ikke laeses, tegnes intet: et punkt uden rulning ville pege paa et andet element.
    const lm = await send('Page.getLayoutMetrics', {});
    const vp = lm && lm.cssLayoutViewport;
    if (!vp || !Number.isFinite(vp.pageX) || !Number.isFinite(vp.pageY)) return null;
    const sted = await send('DOM.getNodeForLocation', { x: Math.round(p.x + vp.pageX), y: Math.round(p.y + vp.pageY) });
    if (!sted || !sted.backendNodeId) return null;
    if (maal.punkt) return { backendNodeId: sted.backendNodeId };   // click_xy: elementet under punktet
    const aaben = await send('DOM.resolveNode', { backendNodeId: sted.backendNodeId, objectGroup: OMRIDS_GRUPPE });
    if (!aaben || !aaben.object || !aaben.object.objectId) return null;
    const svar = await send('Runtime.callFunctionOn', {
      objectId: aaben.object.objectId, functionDeclaration: String(omridsForfader), arguments: [{ value: maal.rekt }],
      objectGroup: OMRIDS_GRUPPE, silent: true,
    });
    const id = svar && svar.result && svar.result.objectId;
    return id ? { objectId: id } : null;
  } catch {
    return null;
  }
}

// Beskeder til Chrome paa den forbindelse, der allerede er der. Overlay kraever DOM-domaenet; begge er tomgang, naar de er slaaet til.
// true = fremhaevningen er sendt; 'udenfor' = sendt, men elementet ligger uden for vinduet (ingen pause); false = intet at fremhaeve,
// og intet er sendt til Overlay. Objektgruppen slippes efter hvert opslag, der kan have lagt en reference i den (css og rekt), ogsaa
// naar intet tegnes - ellers holdt den fjernede noder i live til naeste tegning paa fanen (KAN-1).
async function omridsTegn(tabId, maal, rgb) {
  await vagtEgenSide(tabId);   // som alle andre veje til debuggeren (#188, F3)
  const send = (metode, p) => cdpMedFrist(tabId, metode, p, null, OMRIDS.cdpMs);
  await send('DOM.enable', {});
  await send('Overlay.enable', {});
  const medGruppe = maal.css != null || !maal.punkt;   // click_xy's punkt laaner ingen reference
  try {
    const node = await omridsNode(send, maal);
    if (!node) return false;
    await send('Overlay.highlightNode', { [node.objectId ? 'objectId' : 'backendNodeId']: node.objectId || node.backendNodeId, highlightConfig: omridsUdseende(rgb) });
    return node.udenfor ? 'udenfor' : true;
  } finally {
    if (medGruppe) await send('Runtime.releaseObjectGroup', { objectGroup: OMRIDS_GRUPPE }).catch(() => {});
  }
}

// Kan nogen se fanen? Nej for en baggrundsfane og for et minimeret vindue: dér tages pausen ikke (omridset tegnes alligevel).
// Kan det ikke afgoeres, antages fanen synlig - pausen er det, brugeren har bedt om.
async function omridsFaneSynlig(tabId) {
  try {
    const fane = await chrome.tabs.get(tabId);
    if (!fane || fane.active === false) return false;
    if (fane.windowId != null) {
      const vindue = await chrome.windows.get(fane.windowId);
      if (vindue && vindue.state === 'minimized') return false;
    }
    return true;
  } catch {
    return true;
  }
}

// Kaldes i vaerktoejet lige foer handlingen. maal: { rekt } (vaerktoejets eget opslag har lige maalt og rullet elementet frem),
// { css } (elementet slaas op her, uden at rulle) eller { punkt } (click_xy: elementet under punktet). tilslut: vaerktoejet
// tilslutter alligevel lige efter, saa en fane uden forbindelse faar den nu. udenPause: tegn, men tag ikke pausen (set_combobox: kun
// foerste vaerdi). Svarer true, naar omridset tog tid (tegning, evt. pause), saa kalderen kan maale igen; ellers false. Kaster aldrig.
async function omridsVis(kald, tabId, port, maal) {
  try {
    if (!kald || !Array.isArray(kald.omrids) || !maal) return false;
    const ind = await omridsIndstilling();
    if (!ind || pausetNu) return false;
    if (optagelse && !optagelse.slutter && optagelse.tabId === tabId) return false;
    if (maal.tilslut && !debuggerAttached.has(tabId)) await debuggerAttach(tabId, { forsoeg: 1 });
    if (!debuggerAttached.has(tabId)) return false;
    await vagtEgenSide(tabId);   // ogsaa etikettens maaling (chrome.scripting) holdes ude af udvidelsens egne sider (#188, F3)
    const s = sessions.get(port);
    const rgb = OMRIDS_FARVER[s && s.color] || OMRIDS_FARVER.grey;
    const tegning = omridsTegn(tabId, maal, rgb);
    // Etiketten til loggen: én pr. kald, fra det foerste maal (et select med egen liste faar udloeserens), maalt i udvidelsens egen
    // verden ved det samme element som tegningen: css-vaelgeren eller punktet (omridsPunkt). Den skrives kun, naar noget blev fremhaevet.
    const vilEtiket = kald.etiket === undefined;
    const punkt = omridsPunkt(maal);
    const maaling = !vilEtiket ? Promise.resolve(null)
      : maal.css != null ? omridsFind(tabId, { css: maal.css }) : punkt ? omridsFind(tabId, { punkt }) : Promise.resolve(null);
    maaling.catch(() => {});
    tegning.catch(() => {});
    const etiketP = Promise.all([maaling, tegning])
      .then(([f, t]) => ((t === true || t === 'udenfor') && f && typeof f.etiket === 'string' && f.etiket ? f.etiket : null), () => null);
    kald.omrids.push({ tabId, tegning });   // fjernes ved kaldets slutning, ogsaa naar tegningen kommer efter fristen
    const frist = Date.now() + OMRIDS.tegnMs;   // tegning og etiket deler den samme frist
    const tegnet = await venteMedFrist(tegning.catch(() => false), OMRIDS.tegnMs);
    if (vilEtiket) {
      const etiket = await venteMedFrist(etiketP, frist - Date.now());
      kald.etiket = typeof etiket === 'string' ? etiket : null;
    }
    if (tegnet === true && ind.pause > 0 && !maal.udenPause && !pausetNu && await omridsFaneSynlig(tabId)) {
      await new Promise((ok) => setTimeout(ok, ind.pause));
    }
    return true;
  } catch {
    return false;   // omridset fejler aldrig vaerktoejet
  }
}

// Ved kaldets slutning, foer svaret sendes: omridset fjernes paa hver fane, hvor det kan vaere tegnet - foerst naar tegningen er
// afgjort, saa et sent omrids aldrig bliver staaende. Svaret venter hoejst OMRIDS.skjulMs; resten sker bagefter. Staar en dialog
// aaben, svarer Chrome foerst paa fjernelsen, naar den er besvaret: da staar omridset, til dialogen er besvaret. Kaster aldrig.
async function omridsSkjul(kald) {
  try {
    if (!kald || !Array.isArray(kald.omrids) || !kald.omrids.length) return;
    const faner = new Map();
    for (const o of kald.omrids) faner.set(o.tabId, [...(faner.get(o.tabId) || []), o.tegning]);
    kald.omrids = [];
    const skjul = [...faner].map(([tabId, tegninger]) => Promise.allSettled(tegninger).then(async (udfald) => {
      if (udfald.every((u) => u.status === 'fulfilled' && u.value === false)) return;   // intet blev sendt til Chrome
      await vagtEgenSide(tabId);
      await cdpMedFrist(tabId, 'Overlay.hideHighlight', {}, null, OMRIDS.cdpMs);
    }).catch(() => {}));
    await venteMedFrist(Promise.all(skjul), OMRIDS.skjulMs);
  } catch {
    /* som ovenfor */
  }
}

// ── Message Handler — receives commands from offscreen.js ──────────────────

// 1.35.1: den version, DENNE kode hoerer til. getManifest() kan ikke bruges: skiftes filerne, mens Chrome er lukket, koerer Chrome den gamle
// service worker videre, og dens getManifest() svarer med de NYE filers version (maalt 24/12-2026, 1.35.0 -> 1.35.1). Broen spoerger efter
// den ved opstart og genindlaeser udvidelsen, hvis den er en anden (genindlaesGammelBaggrund i offscreen.js). Skal foelge manifestets
// version (test/release-coherence.test.mjs).
const BAGGRUND_KODE = '1.37.0';

// 1.35 (#188, F8): en kommando udfoeres kun, naar den kommer fra udvidelsens EGET offscreen-dokument, uden fane. Hver anden afsender i
// udvidelsen (en side paa en udvidelsesadresse, en indsproejtet funktion i en fane) kunne ellers koere get_cookies, execute_script
// og resten uden om broen. sender.url baerer dokumentets forespoergsel (offscreen.html?v=...&i=..., se ensureOffscreen), saa
// der sammenlignes paa protokol, vaert og sti - ikke med ===.
function erFraEgetOffscreen(sender) {
  if (!sender || sender.id !== chrome.runtime.id || sender.tab) return false;
  try {
    const dok = new URL(String(sender.url));
    const egen = new URL(chrome.runtime.getURL('offscreen.html'));
    return dok.protocol === egen.protocol && dok.host === egen.host && dok.pathname === egen.pathname;
  } catch { return false; }
}

// 1.35 (#188, del 2b): parringens beskeder (koden, «Remove», statussen) kommer KUN fra popuppen: id'et er udvidelsens eget, der er ingen fane, og
// adressen er popup.html - sammenlignet paa protokol, vaert og sti, ikke med ===. Hver anden side i udvidelsen og hver indsproejtet funktion
// i en fane (altid med en fane) afvises, saa en kode aldrig kan komme andetsteds fra end fra det, brugeren selv har indsat.
function erFraPopup(sender) {
  if (!sender || sender.id !== chrome.runtime.id || sender.tab) return false;
  try {
    const dok = new URL(String(sender.url));
    const egen = new URL(chrome.runtime.getURL('popup.html'));
    return dok.protocol === egen.protocol && dok.host === egen.host && dok.pathname === egen.pathname;
  } catch { return false; }
}

// Baggrunden sender kun de tre operationer videre, og kun med felter af den rigtige form; broen (offscreen.js) tjekker dem igen.
function parringsBesked(msg) {
  if (msg.op === 'status') return { type: 'bmcp_bro_parring', op: 'status' };
  if (msg.op === 'kode') {
    if (typeof msg.kode !== 'string' || msg.kode.length > 64) return null;
    return { type: 'bmcp_bro_parring', op: 'kode', kode: msg.kode, port: Number.isInteger(msg.port) ? msg.port : null };
  }
  if (msg.op === 'fjern') {
    if (typeof msg.server !== 'string' || !/^[0-9a-f]{8}$/.test(msg.server)) return null;
    return { type: 'bmcp_bro_parring', op: 'fjern', server: msg.server };
  }
  return null;
}

// Parringens maerke paa ikonet: mens en forbindelse venter paa en kode, staar der PAIR. Stop-maerket gaar foer, og antallet vender tilbage, naar
// ingen venter laengere (ws_status). Review R1c: er en forbindelse BEVIST (antalBevist > 0), vises ingen opfordring paa ikonet - en falsk server
// kan tilbyde en parring under den aegte servers id, og et PAIR med «paste it» ville goere ham arbejdet; advarslen staar i popuppen.
let parringVenter = 0;
let parringsTitelSat = false;
function malParringsMaerke(antalBevist = 0) {
  if (parringVenter <= 0 || antalBevist > 0 || pausetNu) return false;
  try {
    chrome.action.setBadgeText({ text: 'PAIR' }); chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
    chrome.action.setTitle({ title: 'Agent360 Browser MCP - waiting for a pairing code. Open this popup and paste it.' });
    parringsTitelSat = true;
  } catch { /* intet ikon i proever */ }
  return true;
}

// ── «Godkend login» · browser_fill_secret (1.37, row 2.5b) ───────────────────────────────────────────────────────────────────
//
// Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 4 («Godkend login») and section 5 (S1, A1, A3, A4, A6, A7). The agent names a field and a
// short reason. A card appears in the extension's own popup; the PERSON types the value there and presses Fill; this file writes it into
// the field. The value travels popup -> this worker (a message inside the extension) -> the field, and nowhere else:
//  - not to the server or the agent (the answer carries `filled: true`, a field name and an origin, never the value),
//  - not to storage, the action log or the console (nothing in this block reads or keeps it after the write),
//  - not over the socket, so the session key of row 2.5k (parring-protokol.js) has no part in this tool: nothing is sealed because
//    nothing leaves the extension. «Gem i nøglering» (row 2.5c) is the tool that sends a value to the server, and it will use that key.
//
// What the tool promises, and what it does not (design section 2): it keeps the value out of the conversation, the answers and the logs. It does
// not stop an agent that wants the value: the page holds it until the document is left, and tools outside Browser MCP can read the page.
//
// The rules, each with its design line:
//  - ONE pending request in the whole extension (section 4), not one per session; 30 s without a new card after a refusal (A7).
//  - Only a CLEAN document (A4): if the agent's own JavaScript has run in this tab's document (execute_script, select_frame), the call is refused.
//  - A READ LOCK on the tab from the call until the document changes (A3): page text, picture, script, network read and console are refused.
//  - Only the page's OWN document (S5): the field is looked up in frame 0 only; a frame from another origin is never searched.
//  - The approval is bound to the request id, the tab, the document id and the origin (A6): when any of them changes the card is withdrawn, and
//    the Fill button is locked for a moment after a card appears. The field is held in the extension's isolated world and compared again at the write.
//  - Only popup.html without a tab may approve (S1): erFraPopup. The extension never opens the popup itself; its own badge (KEY) tells the person.
//  - Nothing about a request is written to disk but the ids of the lock (tab -> documents, round 3, R3: chrome.storage.local); the card itself
//    is memory only. A restart of this worker loses the card, and the call ends as secret-restarted.
//  - The card expires after 2 minutes. Refusal, expiry, a closed tab, a changed document, Stop all agents and a closed connection each end the
//    call with their own error code and no value.
// `var`, not `const`: a test shortens the times (the same arrangement as AGENTKODE_FRIST).
var HEMMELIG = { udloebMs: 120000, spaerreMs: 800, pauseMs: 30000 };
const HEMMELIG_MAKS = { felt: 80, grund: 160, vaerdi: 2048, selector: 500 };
const HEMMELIG_UKENDT = 'unknown';
// Round 3, R1x: the mark of a tab that is joined by an opener link to a tab where the agent's code ran (it opened this tab, or this tab opened it, or both hang
// on the same chain). Code in the one can reach the other's document through window.open's handle and window.opener, so the other tab is not clean either,
// and its documents do not stop counting when the page changes: like HEMMELIG_UKENDT it lasts until the tab closes.
const HEMMELIG_TILKNYTTET = 'linked';
let hemmelighed = null;          // the one pending request, or null
let hemmeligPauseTil = 0;        // no new card before this time (after a refusal)
// Both maps hold ids only (a tab, the documents of that tab), never anything the person typed. Every document the lock was bound to stays in
// the list until the tab closes: a document that comes back from the back/forward cache is still the page that holds the value (round 2, N2).
const laeseLaase = new Map();    // tabId -> Set of ids of the documents the read lock is bound to
const agentKodeDok = new Map();  // tabId -> Set of ids of the documents the agent's own JavaScript ran in (HEMMELIG_UKENDT = unknown: unclean until the tab closes)
// Round 4, R1x-k: the links between tabs, kept as tab ids only (never a page, a name or an address), in both directions: tab id -> the ids of the tabs it is
// joined to by a window link (one opened the other with window.open, target=_blank or target=name). The sources are webNavigation.onCreatedNavigationTarget
// (the tab whose page opened the new tab or window, whichever tab was active and whichever window it landed in) and the opener Chrome names when a tab is made
// (tabs.onCreated). They live in the same store as the marks, until the tab closes; when a tab closes, what hung on it is joined directly (hemmeligLedLuk).
const hemmeligLed = new Map();
// The tools that read the page, take a picture of it, run code in it or show what it sent or logged, and the ones that answer with what a field
// holds. browser_network is locked for `read`, and browser_recording for `start` (stopping or asking for status gives nothing away).
// The tools that act are NOT in the list: they still work on a locked tab, and their answers leave out the page's own text (hemmeligRens, below).
const LAESELAAS_METODER = new Set(['get_page_content', 'snapshot', 'extract_list', 'screenshot', 'pdf', 'recording', 'execute_script', 'select_frame',
  'network', 'wait_for_network', 'console_logs', 'set_date', 'download', 'list_frames']);   // 2.5c: a page can put what was typed into a blob and offer it as a download
// The tools that act and answer with text from the page, and what their answers must not carry on a locked tab: a field's text before or after a write
// (the typed text lands next to the value), the text of the element that was clicked or that covers it, and what a list has chosen or offers.
const HEMMELIG_RENSEDE_METODER = new Set(['fill', 'set_combobox', 'select_option', 'click', 'double_click', 'right_click', 'hover', 'click_xy', 'dismiss_overlays']);
const HEMMELIG_RENSEDE_FELTER = ['value', 'actual', 'expected', 'text', 'selected', 'available', 'visible_errors'];

// The lock and the «not clean» mark survive a restart of the service worker (round 2, N1) AND a reload or an update of the extension (round 3, R3:
// Chrome clears storage.session on both, so they are kept in chrome.storage.local). The stored state is ids only - a tab id and the ids of its
// documents, never anything the person typed - under one key, and it is read back before the first call that looks at it.
//  - A read that does not answer within HEMMELIG_LAGER_MS is NOT an empty store. The state stays UNKNOWN, and the unknown counts as locked on
//    every tab (fail closed); the read is tried again at every call that needs it.
//  - Nothing is written while the state is unknown, and the read is tried again before a write: a worker that could not read the store never
//    overwrites what is in it. What changed in the meantime stays in memory and is put together with the stored state when it has been read.
//  - A tab's entry goes when the tab closes, and at start for the tabs that no longer exist (the browser was closed, or a tab closed while this
//    worker slept: tab ids are only good for one browser session, document ids are never used twice).
const HEMMELIG_LAGER = 'bmcpHemmeligTilstand';
var HEMMELIG_LAGER_MS = 1500;           // `var`, not `const`: a test shortens the wait
const HEMMELIG_MAKS_DOKUMENTER = 100;   // per tab; the oldest id goes first (a tab has a handful of documents in its history)
let hemmeligTilstandLaest = false;      // the stored state has been read and put together with memory. false = UNKNOWN
let hemmeligLagerForsoeg = null;        // the read in flight, if any
let hemmeligLagerSkidt = false;         // memory holds a change that has not been stored yet
let hemmeligGemKoe = Promise.resolve(); // the writes, one after the other
const hemmeligLukkedeFaner = new Set(); // tabs that closed while the state was unknown: their stored entries must not come back with the read
function hemmeligTilfoej(kort, tabId, dokId) {   // true when the id was new
  const s = kort.get(tabId) || new Set();
  const ny = !s.has(dokId);
  s.add(dokId);
  for (const x of s) { if (s.size <= HEMMELIG_MAKS_DOKUMENTER) break; if (x !== HEMMELIG_UKENDT && x !== HEMMELIG_TILKNYTTET) s.delete(x); }   // the oldest id goes first; «unknown» and «linked» stay
  kort.set(tabId, s);
  return ny;
}
// Reads the stored state, once at a time. Answers true when the state is known (now or from before), false when the store did not answer within
// the time or answered with something that is not an object. Never rejects.
function hemmeligLaesLager() {
  if (hemmeligTilstandLaest) return Promise.resolve(true);
  if (hemmeligLagerForsoeg) return hemmeligLagerForsoeg;
  const forsoeg = (async () => {
    let g = null;
    try {
      const r = await venteMedFrist(Promise.resolve(chrome.storage.local.get({ [HEMMELIG_LAGER]: null })), HEMMELIG_LAGER_MS);
      if (!r || r === FRIST_UDLOEB || typeof r !== 'object') return false;
      g = r[HEMMELIG_LAGER];
    } catch { return false; }
    // Which tabs exist? If Chrome cannot say, every stored entry is kept (the safe direction).
    let levende = null;
    try {
      const faner = await venteMedFrist(Promise.resolve(chrome.tabs.query({})), HEMMELIG_LAGER_MS);
      if (Array.isArray(faner)) levende = new Set(faner.map((t) => t && t.id).filter((x) => typeof x === 'number'));
    } catch { /* keep every entry */ }
    let fjernet = false;
    const ind = (kort, fra) => {
      for (const [t, ider] of Object.entries(fra && typeof fra === 'object' && !Array.isArray(fra) ? fra : {})) {
        const tabId = Number(t);
        if (!Array.isArray(ider) || !Number.isInteger(tabId)) continue;
        if (hemmeligLukkedeFaner.has(tabId) || (levende && !levende.has(tabId))) { fjernet = true; continue; }
        for (const id of ider) if (typeof id === 'string' && id) hemmeligTilfoej(kort, tabId, id);
      }
    };
    if (g && typeof g === 'object') { ind(laeseLaase, g.laas); ind(agentKodeDok, g.kode); }
    // Round 4: the stored links are taken in as they are; a tab that is gone (it closed while the state was unknown or while the worker slept) is then joined past,
    // so that what hung on it still hangs together. Only the tabs the store named are looked up in `levende`: a tab made while this read was in flight is not in it.
    const lagretLed = g && typeof g === 'object' && g.led && typeof g.led === 'object' && !Array.isArray(g.led) ? g.led : {};
    const lagretIder = new Set();
    for (const [t, ider] of Object.entries(lagretLed)) {
      const tabId = Number(t);
      if (!Array.isArray(ider) || !Number.isInteger(tabId)) continue;
      for (const id of ider) { hemmeligLedTilfoej(tabId, id); if (Number.isInteger(id)) { lagretIder.add(tabId); lagretIder.add(id); } }
    }
    const vaek = new Set(hemmeligLukkedeFaner);
    if (levende) for (const id of lagretIder) if (!levende.has(id)) vaek.add(id);
    for (const id of vaek) if (hemmeligLedLuk(id)) fjernet = true;
    hemmeligLukkedeFaner.clear();
    hemmeligTilstandLaest = true;
    if (fjernet) hemmeligLagerSkidt = true;
    if (hemmeligLagerSkidt) hemmeligTilstandGem();   // what changed while the state was unknown (and the entries that fell away) is stored now
    return true;
  })().catch(() => false);
  const p = forsoeg.finally(() => { if (hemmeligLagerForsoeg === p) hemmeligLagerForsoeg = null; });
  hemmeligLagerForsoeg = p;
  return p;
}
// Stores memory as it is now: ids only. Writes run one after the other. While the state is unknown nothing is written (the read is tried again
// first), so a worker that could not read the store cannot overwrite it; the change stays in memory and is stored after a read that succeeds.
function hemmeligTilstandGem() {
  hemmeligLagerSkidt = true;
  hemmeligGemKoe = hemmeligGemKoe.then(async () => {
    if (!(await hemmeligLaesLager())) return;
    if (!hemmeligLagerSkidt) return;   // an earlier write in the queue has stored it all
    hemmeligLagerSkidt = false;
    const ud = { laas: {}, kode: {} };
    for (const [t, s] of laeseLaase) ud.laas[t] = [...s];
    for (const [t, s] of agentKodeDok) ud.kode[t] = [...s];
    if (hemmeligLed.size) { ud.led = {}; for (const [t, s] of hemmeligLed) ud.led[t] = [...s]; }   // round 4: only when there is a link, so that the stored shape is the old one until then
    const ok = await venteMedFrist(Promise.resolve(chrome.storage.local.set({ [HEMMELIG_LAGER]: ud })).then(() => true, () => false), HEMMELIG_LAGER_MS);
    if (ok !== true) hemmeligLagerSkidt = true;   // not stored: tried again at the next change, or at the next call that reads the lock
  }).catch(() => { hemmeligLagerSkidt = true; });
}
// The lock must be STORED before the card can be filled (round 4, F4). A write that did not go through stays in memory only, and is tried again at the next
// change or the next call that reads the lock: a reload of the extension before that would lose the lock while the value is on the page. So the store is
// written, twice if need be, before the card is shown; if it still does not take it, the request ends without a card (the lock stays in memory and is
// tried again like any other). True when everything in memory is stored.
async function hemmeligGemFoerKort() {
  for (let i = 0; i < 2; i++) {
    hemmeligTilstandGem();
    await hemmeligGemKoe;
    if (!hemmeligLagerSkidt) return true;
  }
  return false;
}
hemmeligLaesLager();   // at start

// Round 4, B1: what a linked refusal says about a tab that another tab opened (a sign-in pop-up). One text, used by the refusal and by the refusal at the tap.
const HEMMELIG_AABNER_VEJ = 'If another tab opened this one (a sign-in pop-up), close both, open the first page again in a new tab (browser_navigate with new_tab: true), run no script there, and open this page from it again.';
const HEMMELIG_NOTER = {
  'invalid-argument': 'browser_fill_secret needs selector (a CSS selector for the field) and reason (what you need the person to fill in, up to 160 characters). Nothing was shown.',
  'css-selector-only': 'Only a CSS selector works here, not a text selector. Nothing was shown.',
  'invalid-selector': 'The selector is not valid CSS. Nothing was shown.',
  'element-not-found': 'No element matches the selector in the page\'s own document. A field inside a frame (for example a 3-D Secure or MitID frame) is not supported. Nothing was shown.',
  'not-a-text-field': 'The selector does not point to a text, password, email, phone, number, search or URL input. Nothing was shown.',
  'field-not-editable': 'The field is disabled or read-only. Nothing was shown.',
  'field-not-visible': 'The field is not visible. Nothing was shown.',
  'page-not-supported': 'The tab must show a web page (http or https). Nothing was shown.',
  'no-active-tab': 'This session has no active tab to ask on. Open or choose the page first (browser_navigate or browser_switch_tab). Nothing was shown.',
  'document-not-clean': 'Your own JavaScript has already run in this tab\'s document (browser_execute_script or browser_select_frame), so the request is refused: that code could hook into the field. Load the page again (browser_navigate), run no script on it, and call again. Nothing was shown.',
  // Round 4, F6: the mark that does not name a document (the extension could not say which one the agent's script ran in) does not fall with a new page.
  'document-not-clean-unknown': 'Your own JavaScript has run in this tab (browser_execute_script or browser_select_frame), and the extension could not tell which document it ran in, so every document in this tab counts as used until the tab is closed: loading the page again does not help. Close the tab (browser_close_tab), open the page in a new tab (browser_navigate with new_tab: true), run no script on it, and call again. Nothing was shown.',
  // Round 3, R1x: the mark that comes from a tab joined to this one by an opener link. Round 4, B1: the way on for a sign-in pop-up (HEMMELIG_AABNER_VEJ).
  'document-not-clean-linked': 'Your own JavaScript has run in a tab that is linked to this one (it opened this tab, or this tab opened it; browser_execute_script or browser_select_frame), and code there can reach this page, so every document in this tab counts as used until the tab is closed: loading the page again does not help. Close the tab (browser_close_tab), open the page in a new tab (browser_navigate with new_tab: true), run no script on it, and call again. ' + HEMMELIG_AABNER_VEJ + ' Nothing was shown.',
  'document-unknown': 'Chrome did not say which document the tab shows, or the extension could not read or store its own record of the documents it has locked or marked, so the request is refused. Nothing was shown. Try again.',
  'secret-busy': 'Another request for a secret is waiting for the person; there is one at a time in the whole extension. Nothing was shown.',
  'secret-paused': 'The person refused a request a moment ago. Wait, tell the person in the chat what you need, and ask again after retry_after_seconds. Nothing was shown.',
  'secret-refused': 'The person refused. Nothing was filled. A new request is possible after 30 seconds.',
  'secret-expired': 'Nobody answered the card within 2 minutes. Nothing was filled.',
  'secret-tab-closed': 'The tab was closed while the card was open. Nothing was filled.',
  'secret-page-changed': 'The page changed while the card was open (another document, another origin or another field). Nothing was filled.',
  'secret-restarted': 'The connection or the extension restarted while the card was open. Nothing was filled.',
  'paused-by-user': 'The person pressed Stop all agents while the card was open. Nothing was filled.',
  'recording-active': 'A recording is running in this tab, and it would film the field and what the person types. Stop it first (browser_recording stop) and ask again. Nothing was shown.',
  'field-rejected-value': 'The page emptied the field again after the value was written, so it did not accept the value. Check the page\'s own message once the tab\'s document changes.',
};

// What may be shown on the card as text from the agent or the page: control characters, line breaks, zero-width characters and
// bidirectional overrides are removed, runs of space are folded, and the text is cut. Shown in the popup with textContent, never as HTML.
const HEMMELIG_TEGN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
function hemmeligTekst(t, maks) {
  const s = String(t ?? '').replace(HEMMELIG_TEGN, ' ').replace(/\s+/g, ' ').trim();
  const tegn = [...s];
  return tegn.length > maks ? tegn.slice(0, maks - 1).join('').trimEnd() + '…' : s;
}

// Is a recording running on this tab (or being started by this session, whose tab is not set yet)?
function hemmeligOptagelseHer(port, tabId) {
  if (!optagelse || optagelse.slutter) return false;
  return optagelse.tabId === tabId || (optagelse.tabId == null && optagelse.session === getSession(port));
}

function hemmeligFejl(error, ekstra = {}) {
  return { ok: false, error, filled: false, sent: false, note: HEMMELIG_NOTER[error] || '', ...ekstra };
}

// The identity of the tab's top document, as Chrome reports it: the documentId changes with every document (a reload, a new address,
// a prerender taking over) and stays through pushState, which is also when a page's JavaScript stays alive. null = not known.
async function hovedDokument(tabId, ms = 1000) {
  try {
    const f = await venteMedFrist(Promise.resolve(chrome.webNavigation.getFrame({ tabId, frameId: 0 })), ms);
    if (!f || f === FRIST_UDLOEB || typeof f.documentId !== 'string' || !f.documentId || typeof f.url !== 'string' || f.errorOccurred) return null;
    if (f.documentLifecycle && f.documentLifecycle !== 'active') return null;
    let origin = null;
    try { const u = new URL(f.url); if (/^https?:$/.test(u.protocol)) origin = u.origin; } catch { /* no origin */ }
    return { id: f.documentId, url: f.url, origin };
  } catch { return null; }
}

// Called by execute_script and select_frame BEFORE the agent's code is sent: this document is not clean from now on.
async function markerAgentKode(tabId) {
  if (typeof tabId !== 'number') return;
  const dok = await hovedDokument(tabId, 400);   // a short wait: this runs inside the time budget of the agent's own call
  // The mark goes into memory at once; it is stored after the stored state has been read, never over it (hemmeligTilstandGem).
  // unknown stays unclean until the tab closes: the safe direction
  if (hemmeligTilfoej(agentKodeDok, tabId, dok ? dok.id : HEMMELIG_UKENDT)) hemmeligTilstandGem();   // a script after the first one in a document changes nothing
  await markerAabnerKreds(tabId);   // round 3, R1x: the tabs this one is joined to by an opener link are not clean from now on either
}

// Round 4, R1x-k: the links. A link joins two tabs both ways (code in the one can reach the other through window.open's handle and window.opener).
// A tab id below 0 (chrome.tabs.TAB_ID_NONE) is no tab, so nothing is ever joined to it. True when the link was new.
function hemmeligLedTilfoej(a, b) {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0 || a === b) return false;
  let ny = false;
  for (const [x, y] of [[a, b], [b, a]]) {
    const s = hemmeligLed.get(x) || new Set();
    if (!s.has(y)) { s.add(y); ny = true; }
    hemmeligLed.set(x, s);
  }
  return ny;
}
// Every tab that hangs on `tabId` through the links, as far as they go (`tabId` itself is not in the answer).
function hemmeligLedKreds(tabId) {
  const set = new Set([tabId]);
  const ko = [tabId];
  while (ko.length) { const t = ko.pop(); for (const n of hemmeligLed.get(t) || []) if (!set.has(n)) { set.add(n); ko.push(n); } }
  set.delete(tabId);
  return set;
}
// A tab closes: its links go, and what hung on it (its opener and its children) is joined directly, a star on the first of them, so that the tabs that
// hung together through it still hang together (siblings stay siblings). True when there was something to change.
function hemmeligLedLuk(tabId) {
  const naboer = hemmeligLed.get(tabId);
  if (!naboer) return false;
  hemmeligLed.delete(tabId);
  for (const n of naboer) { const s = hemmeligLed.get(n); if (s) s.delete(tabId); }
  const [foerste, ...resten] = [...naboer];
  for (const n of resten) hemmeligLedTilfoej(foerste, n);
  for (const n of naboer) if (hemmeligLed.get(n) && hemmeligLed.get(n).size === 0) hemmeligLed.delete(n);
  return true;
}
// A link was made, or a tab that has links turned up: the tab and everything that hangs on it share the mark. If any of them is marked, all of them are.
// When the stored state cannot be read the marks are unknown, and the tab is marked anyway (the safe direction; nothing is written while it is unknown).
function hemmeligLedMaerk(tabId, laest) {
  let skidt = false;
  if (!laest) {
    skidt = hemmeligTilfoej(agentKodeDok, tabId, HEMMELIG_TILKNYTTET);
  } else {
    const kreds = hemmeligLedKreds(tabId);
    kreds.add(tabId);
    if ([...kreds].some((t) => agentKodeDok.has(t))) for (const t of kreds) if (hemmeligTilfoej(agentKodeDok, t, HEMMELIG_TILKNYTTET)) skidt = true;
  }
  if (skidt) hemmeligTilstandGem();
}

// Round 3, R1x: the tabs that the agent's code in `tabId` can reach through a window handle (window.open's return value, window.opener): the chain of tabs
// that opened it, the tabs it opened, and what those opened - the tabs that hang together by Chrome's `openerTabId`, in both directions. The safe direction:
// every such tab counts, whatever its origin (a page changes address, and a handle outlives a navigation). A tab that shows an empty new-tab page is left
// out (Cmd+T gives it the active tab as its opener, and the page has no handle to anything). The query is the main source; tabs.get on the way up is the
// second one, in case the query does not say. A source that does not answer in `ms` is left out: what is known is still marked.
async function hemmeligAabnerKreds(tabId, ms = 400) {
  const kreds = new Set();
  if (typeof tabId !== 'number') return kreds;
  const op = new Map();     // tab id -> the id of the tab that opened it
  const nyFane = new Set(); // tabs that show a new-tab page
  try {
    const alle = await venteMedFrist(Promise.resolve(chrome.tabs.query({})), ms);
    for (const t of Array.isArray(alle) ? alle : []) {
      if (!t || typeof t.id !== 'number') continue;
      if (erNyFaneSide(t.pendingUrl || t.url)) { nyFane.add(t.id); continue; }
      if (typeof t.openerTabId === 'number') op.set(t.id, t.openerTabId);
    }
  } catch { /* the chain below is still walked */ }
  // Up the chain with tabs.get, as far as it goes (a loop in the data ends it too); the query's answer is the fallback for a step tabs.get does not give.
  let nu = tabId;
  let getSvarer = true;   // a tabs.get that does not answer in time is not asked again: the wait for it is spent once, inside the agent's own call
  const set = new Set([tabId]);
  for (let i = 0; i < 32; i++) {
    let f = null;
    if (getSvarer) {
      try { f = await venteMedFrist(Promise.resolve(chrome.tabs.get(nu)), ms); } catch { f = null; }
      if (f === FRIST_UDLOEB) { getSvarer = false; f = null; }
    }
    if (f && erNyFaneSide(f.pendingUrl || f.url) && nu !== tabId) break;
    const o = f && typeof f.openerTabId === 'number' ? f.openerTabId : op.get(nu);
    if (typeof o !== 'number' || set.has(o) || nyFane.has(o)) break;
    op.set(nu, o);
    set.add(o);
    nu = o;
  }
  // Everything that hangs on the same links, both ways, to a fixed point. The links are Chrome's openerTabId as it stands now (above) AND the links the extension
  // has kept since the tabs were made (round 4, R1x-k: Chrome's field is the tab strip's guess and is forgotten or moved; the kept links are not).
  // The kept links are used as they are, also for a tab that shows a new-tab page now (the safe direction), and need no answer from Chrome.
  for (let aendret = true; aendret;) {
    aendret = false;
    for (const [barn, aabner] of op) {
      if (nyFane.has(barn) || nyFane.has(aabner)) continue;
      if (set.has(barn) !== set.has(aabner)) { set.add(barn); set.add(aabner); aendret = true; }
    }
    for (const [a, naboer] of hemmeligLed) {
      for (const b of naboer) if (set.has(a) !== set.has(b)) { set.add(a); set.add(b); aendret = true; }
    }
  }
  for (const t of set) if (t !== tabId) kreds.add(t);
  return kreds;
}
// Marks the tabs joined to `tabId` (see above) as «linked»: from now on they are not clean until they close.
async function markerAabnerKreds(tabId) {
  let skidt = false;
  for (const t of await hemmeligAabnerKreds(tabId)) if (hemmeligTilfoej(agentKodeDok, t, HEMMELIG_TILKNYTTET)) skidt = true;
  if (skidt) hemmeligTilstandGem();
}
// The same look from the other side, for a tab that is about to be asked about (the card, the person's tap): is a tab joined to this one marked? Then this
// tab is marked as well (so that the sync look, which is the last one before the lock, sees it), also when the marked tab closes later. Never rejects.
async function hemmeligAabnerMaerke(tabId) {
  try {
    let maerket = false;
    for (const t of await hemmeligAabnerKreds(tabId)) if (agentKodeDok.has(t)) maerket = true;
    if (maerket && hemmeligTilfoej(agentKodeDok, tabId, HEMMELIG_TILKNYTTET)) hemmeligTilstandGem();
  } catch { /* the marks that are in memory still count */ }
}
// A tab that is made by a tab with a mark is joined to it from the start (the second part of R1x). The state of a restarted worker is read back first; when it
// cannot be read, the tab is marked anyway (the safe direction).
// Round 4, R1x-k: the link is kept as well (in memory at once, before the first wait, so that a call that follows sees it), and the mark is shared along ALL the
// links of the tab, not only the opener: a tab that hangs on a marked tab through an earlier link is marked too.
chrome.tabs.onCreated.addListener((tab) => hemmeligNyFane(tab).catch(() => {}));
async function hemmeligNyFane(tab) {
  if (!tab || typeof tab.id !== 'number' || typeof tab.openerTabId !== 'number') return;
  if (erNyFaneSide(tab.pendingUrl || tab.url)) return;
  if (hemmeligLedTilfoej(tab.openerTabId, tab.id)) hemmeligTilstandGem();
  hemmeligLedMaerk(tab.id, await hemmeligLaesLager());
}
// Round 4, R1x-k: Chrome says which tab's page opened a new tab or window (window.open, target=_blank, target=name), whichever tab was active and whichever
// window the new one landed in. That is the window link itself, not the tab strip's guess (openerTabId). The event can come before or after tabs.onCreated:
// the link and the mark are made on both sides. The listener is registered in the first turn of the worker (MV3), like the others.
chrome.webNavigation.onCreatedNavigationTarget.addListener((d) => hemmeligNavMaal(d).catch(() => {}));
async function hemmeligNavMaal(d) {
  if (!d || typeof d.sourceTabId !== 'number' || typeof d.tabId !== 'number') return;
  if (hemmeligLedTilfoej(d.sourceTabId, d.tabId)) hemmeligTilstandGem();
  hemmeligLedMaerk(d.tabId, await hemmeligLaesLager());
}

// Has the agent's own JavaScript run (or is it about to run) in this tab's document? null = no. Otherwise [error code, extra fields] for the answer.
// The mark is put in BEFORE the code is sent (markerAgentKode), so «not marked now» means that no code of the agent was sent before this look. That is
// why the look is made again late, not only at the start: a script that was sent after the first look has marked the document by the time of the second (R1).
function hemmeligAgentKodeBrugt(tabId, dokId) {
  const brugt = agentKodeDok.get(tabId);
  if (!brugt) return null;
  if (brugt.has(HEMMELIG_UKENDT)) return ['document-not-clean', { note: HEMMELIG_NOTER['document-not-clean-unknown'] }];   // round 4, F6: a new page does not help here
  if (brugt.has(dokId)) return ['document-not-clean', {}];
  if (brugt.has(HEMMELIG_TILKNYTTET)) return ['document-not-clean', { note: HEMMELIG_NOTER['document-not-clean-linked'] }];   // round 3, R1x: like «unknown», a new page does not help
  return null;
}
// At the person's tap: the same look, and the answer that ends the request when the document has been used since the card was made.
function hemmeligUrentVedTryk(mit) {
  const f = hemmeligAgentKodeBrugt(mit.tabId, mit.dokId);
  if (!f) return null;
  const m = agentKodeDok.get(mit.tabId);
  const forbundet = !!m && m.has(HEMMELIG_TILKNYTTET) && !m.has(HEMMELIG_UKENDT) && !m.has(mit.dokId);   // the mark that made the refusal comes from a linked tab
  return hemmeligSvarFraKode(f[0], { note: 'Your own JavaScript was sent to ' + (forbundet ? 'a tab linked to this one (it opened this tab, or this tab opened it)' : 'this tab')
    + ' (browser_execute_script or browser_select_frame) while the card was open, so the request was withdrawn at the tap. '
    + (mit.art === 'noeglering' ? 'Nothing was saved. ' : 'Nothing was filled. ')
    + (forbundet ? 'Close the tab (browser_close_tab), open the page in a new tab (browser_navigate with new_tab: true), run no script on it, and call again. ' + HEMMELIG_AABNER_VEJ : 'Load the page again (browser_navigate), run no script on it, and call again.') });
}

// The tab a call reads from, as the tool itself picks it: the session's active tab, except browser_network read, which reads the capture
// that `tab_id` names (a number or its text), else the one on the active tab, else the session's only one - which may be another tab (round 2, N3).
// With no capture to read, the tab is the one named, or else the active one (the tool then answers that nothing is captured).
function laeseMaal(port, method, params) {
  const session = sessions.get(port);
  const aktiv = session && typeof session.activeTabId === 'number' ? session.activeTabId : null;
  if (method !== 'network') return aktiv;   // the other tools ignore tab_id: an id of another tab must not move the check away from the tab they read
  if (!session) return null;
  const oensket = params?.tab_id == null || params.tab_id === '' ? null : Number(params.tab_id);
  if (oensket != null && !Number.isInteger(oensket)) return aktiv;
  netRydGamle();   // as the tool does before it looks (round 3, R5): an old, broken-off capture is cleared first, and may be the one that is NOT chosen
  const { fundet } = netFind(session, session.activeTabId, oensket);
  return fundet ? fundet[0] : oensket ?? aktiv;
}

// Is this tab showing a document the read lock is bound to? An unknown document counts as locked (the safe direction), and so does every tab
// while the stored lock could not be read (round 3, R3).
async function hemmeligLaast(tabId) {
  if (!hemmeligTilstandLaest) return true;
  if (typeof tabId !== 'number' || !laeseLaase.has(tabId)) return false;
  const dok = await hovedDokument(tabId);
  return !dok || laeseLaase.get(tabId).has(dok.id);
}

// The read lock. Returns the answer to give, or null when the call may go on. The lock ends when the tab shows another document; it
// stays in the list, though, so the same document coming back from the back/forward cache is locked again.
// Does the lock look at this call at all? The rule is the same before and after the call.
function laeseLaasGaelder(method, params) {
  if (!LAESELAAS_METODER.has(method)) return false;
  if (method === 'network' && params?.action !== 'read') return false;
  if (method === 'recording' && params?.action !== 'start') return false;
  if (method === 'download' && params?.abort === true) return false;   // 2.5c: the server ending a download is not a read
  return true;
}
async function laeseLaasSvar(port, method, params) {
  if (!laeseLaasGaelder(method, params)) return null;
  // A lock that cannot be read counts as a lock on every tab; the read is tried again here (round 3, R3).
  const kendt = await hemmeligLaesLager();
  if (kendt && hemmeligLagerSkidt) hemmeligTilstandGem();   // a write that did not go through is tried again
  if (kendt && !laeseLaase.size) return null;
  const tabId = laeseMaal(port, method, params);
  if (kendt && !(await hemmeligLaast(tabId))) return null;
  return { ok: false, error: 'tab-locked-for-secret', sent: false, tab_id: tabId,
    note: kendt
      ? 'This tab is locked for reading: browser_fill_secret was called on this document, and the value the person gave may be on it, so page ' +
        'text, pictures, scripts, network reads, console logs, date fields, storage, cookies and frame lists are refused until the tab loads another ' +
        'document (browser_navigate, or the page\'s own navigation), its title is left out and its address is cut to the origin. Clicking and typing still work, but browser_fill answers without the field\'s text. Nothing was read.'
      : 'The extension could not read which tabs are locked for reading (browser_fill_secret was used on one), so every tab counts as locked until it can: page ' +
        'text, pictures, scripts, network reads, console logs and date fields are refused. Clicking and typing still work, but browser_fill answers without the ' +
        'field\'s text. Nothing was read. Try again in a moment.' };
}

// Storage is shared by every tab of an origin and cookies by the whole site: a locked document shown anywhere there refuses them.
async function hemmeligSiteSvar(port, method, params, sendt) {
  if (method !== 'get_local_storage' && method !== 'get_cookies') return null;
  const afvis = (tabId) => ({ ok: false, error: 'tab-locked-for-secret', sent: sendt, tab_id: tabId,
    note: 'A tab of this site shows a document locked for reading (browser_fill_secret was called on it, and the page may have copied the typed value ' +
      'into storage or a cookie), so nothing from storage or cookies is passed on. Load another document in that tab (browser_navigate) first.' });
  if (!hemmeligTilstandLaest && !(await hemmeligLaesLager())) return afvis(sessions.get(port)?.activeTabId ?? null);
  if (!laeseLaase.size) return null;
  const adresse = (id) => chrome.tabs.get(id).then((t) => new URL(t.url), () => null).catch(() => null);
  const omraade = (vaert) => vaert.split('.').slice(-2).join('.');
  const aktiv = sessions.get(port)?.activeTabId;
  let passer;
  if (method === 'get_local_storage') {
    const oprindelse = (await adresse(aktiv))?.origin;
    passer = (u) => u.origin === oprindelse;
  } else {
    let spurgt;
    try { spurgt = new URL('http://' + String(params.domain).trim().replace(/^\.+/, '') + '/').hostname; } catch { return null; }
    // get_cookies also answers for a parent of the page's host ("com"), so the same reach counts here.
    passer = (u) => omraade(u.hostname) === omraade(spurgt) || u.hostname.endsWith('.' + spurgt);
  }
  for (const t of laeseLaase.keys()) {
    if (!(await hemmeligLaast(t))) continue;
    const u = await adresse(t);
    if ((method === 'get_local_storage' && t === aktiv) || (u && passer(u))) return afvis(t);
  }
  return null;
}

async function faneTilListe(t) {   // one tab in the error without an active tab
  if (!hemmeligTilstandLaest) await hemmeligLaesLager();
  return await hemmeligLaast(t.id) ? `${t.id} "" ${hemmeligOprindelse(t.url)}`
    : `${t.id} ${JSON.stringify(String(t.title || '').slice(0, 60))} ${String(t.url).slice(0, 100)}`;
}
const hemmeligOprindelse = (u) => { try { const a = new URL(u); return /^https?:$/.test(a.protocol) ? a.origin + '/' : ''; } catch { return ''; } };
// A locked tab's title, address and dialog text are page text too: a page can copy the typed value into them, so every answer leaves them out.
async function hemmeligSkjulSide(port, svar) {
  if (!svar || typeof svar !== 'object' || Array.isArray(svar)) return svar;
  if (!hemmeligTilstandLaest) await hemmeligLaesLager();
  if (hemmeligTilstandLaest && !laeseLaase.size) return svar;
  const skjul = async (o, ellers) => {
    if (!o || typeof o !== 'object') return o;
    const ud = { ...o };
    let skjult = false, aendret = false;
    const saet = (k, v) => { if (ud[k] && ud[k] !== v) { ud[k] = v; skjult = aendret = true; } };
    if (await hemmeligLaast(typeof o.tab_id === 'number' ? o.tab_id : typeof o.id === 'number' ? o.id : ellers)) {
      saet('title', '');
      for (const k of ['url', 'pending_url', 'frame_url']) if (typeof ud[k] === 'string') saet(k, hemmeligOprindelse(ud[k]));
      if (ud.dialog_type) saet('message', '');
      for (const k of ['dialog_open', 'dialogInfo']) if (ud[k]?.message) { ud[k] = { ...ud[k], message: '' }; skjult = aendret = true; }
      if (skjult) ud.page_text_hidden = true;
    }
    for (const k of ['tabs', 'earlier_new_tabs']) {
      if (!Array.isArray(ud[k])) continue;
      const liste = await Promise.all(ud[k].map((x) => skjul(x, null)));
      if (liste.some((x, i) => x !== ud[k][i])) { ud[k] = liste; aendret = true; }
    }
    return aendret ? ud : o;
  };
  return skjul(svar, sessions.get(port)?.activeTabId ?? null);
}

// The id of a tab's top document, but only for a tab that has lock entries: a tab that never had a card costs no extra look. HEMMELIG_UKENDT when Chrome
// does not say which document the tab shows. The recording (round 4, F3) and the reading tools (round 5, F1-rest) measure it before they run and compare
// it with the same measurement afterwards: a look before and a look after are snapshots, and the locked document may have come and gone in between.
async function laasDokumentId(tabId) {
  if (typeof tabId !== 'number' || !laeseLaase.has(tabId)) return null;
  const dok = await hovedDokument(tabId);
  return dok ? dok.id : HEMMELIG_UKENDT;
}

// The lock looked at again AFTER a reading tool has answered (round 4, F1; the same rule as browser_fill's, round 3, R2). The tab may have shown
// another document when the lock was looked at before the call, and the locked one (the back/forward cache: the person presses Back, or the agent's
// own history.back() from a script on the open document) by the time the call took its picture or read the text. Then nothing of the answer is passed
// on. `maal` is the tab the call read, measured before it ran; the tab the call would read now is looked at too. browser_recording start is left
// out: its answer carries nothing from the page, and the recording loop takes no picture of a locked document (the status says so).
// Round 5 (F1-rest): the look after the call is a snapshot. The locked document may have been shown while the call ran and be gone again (a navigation) by
// the time of the look, and the answer would carry its picture or text. `dokFoer` is the id of the tab's top document from before the call (laasDokumentId,
// only for a tab that has lock entries): another id afterwards refuses the answer as well, and so does an id that was not known before the call
// (HEMMELIG_UKENDT). The two looks after the call (the lock, then the id) are two separate getFrame calls and may disagree, so one cannot stand in for the other.
async function laeseLaasEfter(port, method, params, svar, maal, dokFoer = null) {
  if (method === 'recording' || !laeseLaasGaelder(method, params)) return svar;
  if (hemmeligTilstandLaest && !laeseLaase.size) return svar;   // no lock, no extra step
  const afvis = (tabId, note) => ({ ok: false, error: 'tab-locked-for-secret', sent: true, tab_id: tabId, note });
  for (const tabId of new Set([maal, laeseMaal(port, method, params)])) {
    if (!(await hemmeligLaast(tabId))) continue;
    return afvis(tabId, 'The tab showed a document locked for reading while the call ran (browser_fill_secret was called on it, and the value the person gave may be on it), ' +
      'so nothing the call returned is passed on. The call itself may have run. Load another document (browser_navigate) before you read the page.');
  }
  if (dokFoer !== null && (dokFoer === HEMMELIG_UKENDT || (await laasDokumentId(maal)) !== dokFoer)) {
    return afvis(maal, 'The tab moved to another document while the call ran, and a document of this tab is locked for reading (browser_fill_secret was called on it, and the ' +
      'value the person gave may have been on the page for a moment), so nothing the call returned is passed on. The call itself may have run. Read again once the page has ' +
      'settled, or load another document (browser_navigate) first.');
  }
  return svar;
}

// The tools that act still work on a locked tab, but their answers leave out the page's own text (HEMMELIG_RENSEDE_FELTER): browser_fill with a text= selector
// types next to what the person gave and reads the field back, and a click on «text=…» answers with the text of the element it hit, which the page can
// have put the value in. The flags that say whether the action landed stay, and so does what the agent itself wrote.
async function hemmeligRens(port, method, params, svar, laastFoer = false) {
  if (!HEMMELIG_RENSEDE_METODER.has(method) || !svar || typeof svar !== 'object') return svar;
  if (!laastFoer && hemmeligTilstandLaest && !laeseLaase.size) return svar;   // no lock anywhere: no extra look at the page
  // Locked before the call or after it (round 3, R2): a page that sends its form while fill reads the field back is another document by the time
  // of this check, and the answer carries the field's text all the same.
  if (!laastFoer && !(await hemmeligLaast(laeseMaal(port, method, params)))) return svar;
  const ud = { ...svar };
  let rensede = false;
  for (const k of HEMMELIG_RENSEDE_FELTER) if (k in ud) { delete ud[k]; rensede = true; }
  const uden = (o, felt) => { if (!o || typeof o !== 'object' || !(felt in o)) return o; const { [felt]: _vaek, ...rest } = o; rensede = true; return rest; };
  for (const k of ['covered_by', 'blokeret']) if (ud[k]) ud[k] = uden(ud[k], 'text');   // what lies on top of the element
  if (Array.isArray(ud.results)) ud.results = ud.results.map((r) => ['selected', 'clicked', 'field_text'].reduce(uden, r));   // browser_set_combobox: one row per value the agent asked for
  if (Array.isArray(ud.dismissed)) ud.dismissed = ud.dismissed.map((r) => uden(r, 'label'));   // the text of the button that was pressed
  // browser_select_option tells in its own words what the field stands on: the words stay, the field's text goes.
  const omskriv = (k, moenster, nyt) => { if (typeof ud[k] === 'string' && moenster.test(ud[k])) { ud[k] = ud[k].replace(moenster, nyt); rensede = true; } };
  if (method === 'select_option') {
    omskriv('error', /: set ".*", the field is on ".*", and nothing/s, ', and nothing');
    omskriv('note', /^The field reset itself to ".*", and the page changed/s, 'The field reset itself, and the page changed');
  }
  if (rensede) ud.field_text_hidden = true;
  // The page may have sent its form: the new address can carry what was typed.
  if (laastFoer && typeof ud.url === 'string' && ud.url !== hemmeligOprindelse(ud.url)) { ud.url = hemmeligOprindelse(ud.url); ud.page_text_hidden = true; }
  return ud;
}

// Runs in the page's ISOLATED world (the extension's own JavaScript world: the page cannot see its variables or call it). Serialized by
// chrome.scripting.executeScript, so it uses nothing from this file. `handling` is 'find' (look the field up and hold on to it) or
// 'udfyld' (write the value into the field that was found, if it is still the same one).
function hemmeligtFelt(handling, selector, kortId, forventet, vaerdi) {
  const reg = (globalThis.__bmcpHemmelige ||= new Map());
  const tekst = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const fakta = (el) => {
    const tag = String(el.tagName || '').toUpperCase();
    const type = tag === 'INPUT' ? String(el.type || 'text').toLowerCase() : null;
    let r = null; try { r = el.getBoundingClientRect(); } catch { /* no box */ }
    let stil = null; try { stil = getComputedStyle(el); } catch { /* no style */ }
    let label = '';
    try {
      const fraLabel = el.labels && el.labels[0] ? el.labels[0].textContent : '';
      const ved = (el.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map((i) => (document.getElementById(i) || {}).textContent || '').join(' ');
      label = tekst(fraLabel || el.getAttribute('aria-label') || ved || el.placeholder || el.name || el.id || '');
    } catch { /* no label */ }
    let deaktiveret = !!el.disabled;
    try { deaktiveret = deaktiveret || !!(el.matches && el.matches(':disabled')); } catch { /* keep */ }
    return { tag, type, label, disabled: deaktiveret, readOnly: !!el.readOnly,
      synlig: !!(r && r.width > 0 && r.height > 0 && stil && stil.visibility !== 'hidden' && stil.display !== 'none'), tilsluttet: !!el.isConnected };
  };
  if (handling === 'find') {
    let el = null;
    try { el = document.querySelector(selector); } catch { return { fejl: 'invalid-selector' }; }
    if (!el) return { fejl: 'not-found' };
    reg.clear();   // one pending request: nothing older is kept
    reg.set(kortId, new WeakRef(el));
    return { fakta: fakta(el), origin: String(location.origin) };
  }
  if (handling === 'udfyld') {
    const ref = reg.get(kortId);
    reg.delete(kortId);
    const el = ref && ref.deref();
    if (!el || !el.isConnected) return { fejl: 'field-gone' };
    const f = fakta(el);
    if (f.tag !== 'INPUT' || f.type !== forventet.type || f.label !== forventet.label || f.disabled || f.readOnly || !f.synlig
      || String(location.origin) !== forventet.origin) return { fejl: 'field-changed' };
    el.focus();
    // The native setter of the extension's own world, then the events a user's typing would give: a framework that watches the value
    // (React) sees a change, and nothing the page installed on the element in its own world is called to hand the page a second copy.
    const saet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    saet.call(el, vaerdi);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const nu = String(el.value);
    return { landede: nu === vaerdi ? 'same' : nu === '' ? 'empty' : 'other' };
  }
  return { fejl: 'bad-handling' };
}

const HEMMELIGE_TYPER = new Set(['text', 'password', 'email', 'tel', 'number', 'search', 'url']);
// What kind of field may be filled (pure: tested without a page). null = fine; otherwise the error code.
function vurderHemmeligtFelt(f) {
  if (!f || typeof f !== 'object' || f.tilsluttet === false) return 'element-not-found';
  if (f.tag !== 'INPUT' || !HEMMELIGE_TYPER.has(f.type)) return 'not-a-text-field';
  if (f.disabled || f.readOnly) return 'field-not-editable';
  if (!f.synlig) return 'field-not-visible';
  return null;
}

// ── «Gem i nøglering» · browser_secret_to_keychain (1.37, row 9.5) ──────────────────────────────────────────────────────────────
// The same slot, lock, clean-document rule, 2-minute card and 30 s pause as browser_fill_secret (hemmeligAnmod with art 'noeglering'); what is
// different is where the value comes from. The agent names an element and a keychain name, never a value. The extension reads the value ONCE, in its
// isolated world, after the element has been vetted (what it is, not what the page says it is), and holds it in memory until the person's tap. The tap
// stores THAT value (it is not read again). The value then leaves this file in one place, the answer to the bridge page (`__forsegl`), which seals it
// with the session key of the pairing before it goes to the server; a bridge that has no such key answers secret-needs-pairing and nothing goes.
const NOEGLERI_NAVN = /^[A-Za-z0-9._-]{1,64}$/;
const PRAEFIKS_NOEGLERI = 'browser-mcp.';   // the fixed prefix of the keychain service name (mcp-server/noeglering.js, PRAEFIKS)
// The longest text that is read, in UTF-8 bytes: the same as the server's (mcp-server/noeglering.js, VAERDI_MAKS_BYTES). `security -i` reads 4095 characters
// of a line, and the value goes on that line as hex, so with the longest names and -U 1950 bytes still fit (K1). The sealed value itself may be 2048 (parring-protokol.js).
const NOEGLERI_MAKS_BYTES = 1950;
const NOEGLERI_INPUT = new Set(['text', 'search', 'url', 'tel', 'email', 'number']);
// Elements that are never «text that is shown»: structure, controls, frames and media. Everything else that is not editable may be read.
const NOEGLERI_FORBUDT = new Set(['HTML', 'BODY', 'HEAD', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SELECT', 'OPTION', 'BUTTON', 'IFRAME', 'FRAME', 'FRAMESET',
  'OBJECT', 'EMBED', 'FORM', 'CANVAS', 'VIDEO', 'AUDIO', 'IMG', 'SVG', 'INPUT', 'TEXTAREA']);
// A field that holds a password, a one-time code or a card number is refused as a second layer, whatever the page calls it.
const NOEGLERI_AUTOCOMPLETE = /one-time-code|current-password|new-password|(^|\s)cc-/i;
const NOEGLERI_FOELSOM = /pass(word|wd|phrase|code)|\bpin\b|\botp\b|\btotp\b|one[-_ ]?time|\b2fa\b|\bmfa\b|\bcvv\b|\bcvc\b|card[-_ ]?(number|no\b|num)|\bccnum\b|(verification|security|auth(entication)?|sms)[-_ ]?code/i;

// Runs in the page's ISOLATED world, serialized by chrome.scripting.executeScript (it uses nothing from this file). 'find' looks the element up and
// holds on to it; 'laes' reads its value, once, if it still has the facts that were vetted. The facts say what the element IS (its tag, whether it can be
// edited, whether it holds fields), not what the page says about itself. Only 'laes' ever returns a value.
function noegleriFelt(handling, selector, kortId, forventet) {
  const reg = (globalThis.__bmcpHemmelige ||= new Map());
  const tekst = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const fakta = (el) => {
    const tag = String(el.tagName || '').toUpperCase();
    const type = tag === 'INPUT' ? String(el.type || 'text').toLowerCase() : null;
    const att = (n) => { try { return String((el.getAttribute && el.getAttribute(n)) || ''); } catch { return ''; } };
    let r = null; try { r = el.getBoundingClientRect(); } catch { /* no box */ }
    let stil = null; try { stil = getComputedStyle(el); } catch { /* no style */ }
    let label = '';
    try {
      const fraLabel = el.labels && el.labels[0] ? el.labels[0].textContent : '';
      const ved = att('aria-labelledby').split(/\s+/).filter(Boolean).map((i) => (document.getElementById(i) || {}).textContent || '').join(' ');
      label = tekst(fraLabel || att('aria-label') || ved || el.placeholder || el.name || el.id || '');
    } catch { /* no label */ }
    let deaktiveret = !!el.disabled;
    try { deaktiveret = deaktiveret || !!(el.matches && el.matches(':disabled')); } catch { /* keep */ }
    let redigerbar = !!el.isContentEditable;
    try { redigerbar = redigerbar || !!(el.hasAttribute && el.hasAttribute('contenteditable') && att('contenteditable').toLowerCase() !== 'false'); } catch { /* keep */ }
    let harFelter = false;
    try { harFelter = !!(typeof el.querySelector === 'function' && el.querySelector('input,textarea,select,[contenteditable]:not([contenteditable="false"])')); } catch { /* keep */ }
    return { tag, type, label, navn: tekst(el.name), id: tekst(el.id), auto: tekst(att('autocomplete')), disabled: deaktiveret, readOnly: !!el.readOnly,
      redigerbar, harFelter, synlig: !!(r && r.width > 0 && r.height > 0 && stil && stil.visibility !== 'hidden' && stil.display !== 'none'), tilsluttet: !!el.isConnected };
  };
  if (handling === 'find') {
    let el = null;
    try { el = document.querySelector(selector); } catch { return { fejl: 'invalid-selector' }; }
    if (!el) return { fejl: 'not-found' };
    // A key split over siblings («sk_live_» in one span, the rest in the next) is read from the element that holds all of it, or not at all.
    const styl = (n) => { try { return getComputedStyle(n).display || ''; } catch { return ''; } };
    const txt = (n) => {
      if (n.nodeType === 3) { const t = String(n.nodeValue || ''); return !t.trim() && /flex|grid/.test(styl(n.parentNode)) ? '' : t; }
      return n.nodeType !== 1 || styl(n) === 'none' ? '' : String(n.textContent || '');
    };
    const nabo = (n, vej) => { let s = n[vej]; while (s && s.tagName !== 'BR' && !txt(s)) s = s[vej]; return s; };
    const stykke = (n) => /^[A-Za-z0-9_\-.\/+=:]+$/.test(txt(n).trim()) && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA|LABEL)$/.test(n.tagName || '') && !(n.getAttribute && n.getAttribute('role') === 'button');
    const roerer = (a, b) => {
      if (/\s$/.test(txt(a)) || /^\s/.test(txt(b))) return false;
      if (a.nodeType === 3 || b.nodeType === 3) return true;
      if (styl(a) === 'table-cell' || styl(b) === 'table-cell') return false;
      const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
      return Math.min(x.bottom, y.bottom) > Math.max(x.top, y.top) ? y.left - x.right <= 1.5 : styl(a).startsWith('inline') && styl(b).startsWith('inline');
    };
    const limet = (a, b) => !!a && !!b && stykke(a) && stykke(b) && roerer(a, b);
    const afNoegle = (n) => !!n && /[0-9_]|-$|[a-z][A-Z]|^(AKIA|AIza)$/.test(txt(n).trim());   // «Copy» and «Reveal» are not a piece of a key
    const foer = nabo(el, 'previousSibling'), efter = nabo(el, 'nextSibling');
    let delt = false;
    if ((limet(foer, el) && afNoegle(foer)) || (limet(el, efter) && afNoegle(efter))) {
      const p = el.parentNode;
      const boern = p && p.nodeType === 1 ? Array.from(p.childNodes).filter((n) => n.tagName === 'BR' || txt(n)) : [];
      while (boern.length && boern[0].nodeType === 3 && !txt(boern[0]).trim()) boern.shift();
      while (boern.length && boern.at(-1).nodeType === 3 && !txt(boern.at(-1)).trim()) boern.pop();
      if (boern.length < 2 || !boern.every((n, i) => !i || limet(boern[i - 1], n))) return { fejl: 'field-split' };
      el = p;
      delt = true;
    }
    reg.clear();   // one pending request: nothing older is kept
    reg.set(kortId, [new WeakRef(el), delt]);
    return { fakta: fakta(el), origin: String(location.origin) };
  }
  if (handling === 'laes') {
    const [ref, delt] = reg.get(kortId) || [];
    reg.delete(kortId);
    const el = ref && ref.deref();
    if (!el || !el.isConnected) return { fejl: 'field-gone' };
    const f = fakta(el);
    for (const k of ['tag', 'type', 'label', 'navn', 'id', 'auto', 'disabled', 'readOnly', 'redigerbar', 'harFelter', 'synlig']) if ((f[k] ?? null) !== (forventet[k] ?? null)) return { fejl: 'field-changed' };   // Chrome leaves a null out of an object it passes in (measured 25/12)
    if (String(location.origin) !== forventet.origin) return { fejl: 'field-changed' };
    const form = f.tag === 'INPUT' || f.tag === 'TEXTAREA';
    const v = form ? el.value : (typeof el.innerText === 'string' ? el.innerText : el.textContent);
    return { vaerdi: String(v ?? '').replace(delt ? /[\r\n]+/g : /$^/, '').trim() };   // split: a flex row gives a line break between the pieces
  }
  return { fejl: 'bad-handling' };
}

// What kind of element may be read (pure: tested without a page). null = fine; otherwise the error code. A password field, a one-time code field and a card
// field are refused first (the second layer); then everything that can be edited; then what is not text that is shown.
function vurderNoegleriFelt(f) {
  if (!f || typeof f !== 'object' || f.tilsluttet === false) return 'element-not-found';
  const tag = String(f.tag || '');
  if (f.type === 'password' || NOEGLERI_AUTOCOMPLETE.test(String(f.auto || '')) || [f.label, f.navn, f.id, f.auto].some((s) => NOEGLERI_FOELSOM.test(String(s || '')))) return 'field-sensitive';
  if (f.redigerbar || f.harFelter) return 'field-editable';
  if (tag === 'INPUT') {
    if (!NOEGLERI_INPUT.has(f.type)) return 'not-a-text-field';
    if (!f.readOnly && !f.disabled) return 'field-editable';
  } else if (tag === 'TEXTAREA') {
    if (!f.readOnly && !f.disabled) return 'field-editable';
  } else if (!tag || NOEGLERI_FORBUDT.has(tag)) return 'not-a-text-field';
  if (!f.synlig) return 'field-not-visible';
  return null;
}
// The card shows the first and last characters: 4 at each end of a value of 16 or more, a quarter at each end of a shorter one, so never more than half of it.
function noegleriVisning(v) {
  const t = [...String(v)];
  const k = Math.min(4, Math.floor(t.length / 4));
  return k > 0 ? t.slice(0, k).join('') + '…' + t.slice(-k).join('') : '';
}
// Does the element's label carry (a part of) the value? The label goes to the agent as `field` and stands on the card, so it must not hold the key (F1/F1b/F2).
// True when the label and the value share 8 characters in a row (a shorter value: all of it), or one holds the other (a label of 6 or more). Line breaks,
// spaces and control characters are left out of both first: the label has been folded (hemmeligTekst, tekst()) and the value has not. The label tested is the
// one that would be sent, so the cut at 80 characters is already made.
// Round 3, F1k: compared twice, once as written (spaces and control characters left out) and once on letters and digits only, in lower case (so that capital
// letters, groups with a hyphen, NBSP and zero-width characters between the groups do not hide the key).
function noegleriEtiketBaererVaerdi(navn, v) {
  const rensGammel = (t) => String(t ?? '').replace(HEMMELIG_TEGN, '').replace(/\s+/g, '');
  const rensNy = (t) => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  for (const rens of [rensGammel, rensNy]) {
    const n = rens(navn), w = rens(v);
    if (w.length < 6 || n.length < 6) continue;
    if (n.includes(w) || w.includes(n)) return true;
    const k = Math.min(8, w.length);
    for (let i = 0; i + k <= w.length; i++) if (n.includes(w.slice(i, i + k))) return true;
  }
  return false;
}

// A value that cannot be sealed: not well-formed Unicode text, or over the ceiling in UTF-8 bytes.
const NOEGLERI_LOES_SURROGAT = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
function noegleriVaerdiFejl(v) {
  if (typeof v !== 'string' || v.length < 1) return 'value-empty';
  if (NOEGLERI_LOES_SURROGAT.test(v)) return 'value-unusable';
  if (new TextEncoder().encode(v).length > NOEGLERI_MAKS_BYTES) return 'value-too-long';
  return null;
}
// The notes of the keychain tool for the refusals that are about the element (the fill tool's texts talk about a field that is filled).
const NOEGLERI_UDV_NOTER = {
  'invalid-argument': 'browser_secret_to_keychain needs selector (a CSS selector), service and account. Nothing was shown.',
  'invalid-keychain-name': 'service and account may only hold letters, digits, dot, hyphen and underscore, 1 to 64 characters each. Nothing was shown.',
  'not-a-text-field': 'The selector does not point to text that is shown, or to a read-only or disabled text field. Nothing was shown.',
  'field-editable': 'The element can be edited (an editable field, or text inside an editable area), so a page could change what it holds. Only text that is shown, or a read-only or disabled field, is read. Nothing was shown.',
  'field-sensitive': 'The element looks like a password, a one-time code or a card number. Those are not stored with this tool. Nothing was shown.',
  'field-split': 'The text runs on without a space into the element next to it, so this looks like a part of a key, and the element around them holds more than the key. Nothing was shown. Give the selector of an element that holds the whole key and nothing else, or ask the person to copy it.',
  'value-empty': 'The element holds no text. Nothing was shown.',
  'value-unusable': 'The text of the element cannot be stored (it is not well-formed text). Nothing was shown.',
  'value-too-long': 'The text of the element is longer than 1950 bytes. Nothing was shown.',
};

function nytHemmeligId() {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// The icon: its own mark for a secret (KEY), different from «!» for browser_ask_user and PAIR for pairing. Only the person's own click on the
// icon opens the popup; the extension never opens it (design section 4).
let hemmeligTitelSat = false;
function malHemmeligMaerke() {
  if (!hemmelighed || hemmelighed.afsluttet || hemmelighed.tilstand === 'forbereder' || pausetNu) return false;
  try {
    chrome.action.setBadgeText({ text: 'KEY' }); chrome.action.setBadgeBackgroundColor({ color: '#7c3aed' });
    chrome.action.setTitle({ title: hemmelighed.art === 'noeglering'
      ? 'Agent360 Browser MCP - an agent asks you to save a key from a page in your keychain. Open this popup to see which.'
      : hemmelighed.art === 'basic-auth'
        ? 'Agent360 Browser MCP - a site asks you to log in. Open this popup to type your user name and password.'
        : 'Agent360 Browser MCP - an agent asks you to type a password or a code. Open this popup to see what for.' });
    hemmeligTitelSat = true;
  } catch { /* no icon in tests */ }
  return true;
}
function gendanMaerke() {
  try {
    if (hemmeligTitelSat) { hemmeligTitelSat = false; if (!pausetNu) chrome.action.setTitle({ title: '' }); }
    const antal = [...sessions].filter(([k, s]) => Number(k) > 0 && s.beholdt !== true).length;
    chrome.action.setBadgeText({ text: antal > 0 ? String(antal) : '' });
    chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
    malPauseMaerke() || malOptagelsesMaerke();
  } catch { /* no icon in tests */ }
}
// A small, non-secret flag in memory-only storage that wakes an open popup (it holds the request id, never the value).
function hemmeligMarkering() {
  try { Promise.resolve(chrome.storage.session.set({ bmcpHemmelig: hemmelighed && !hemmelighed.afsluttet ? hemmelighed.id : null })).catch(() => {}); } catch { /* no storage */ }
}

// Ends the pending request, once. `svar` is what the agent gets (never a value). `pause`: a refusal, which also starts the 30 s wait.
function afsluttHemmelig(mit, svar, { pause = false } = {}) {
  if (!mit || mit.afsluttet) return false;
  mit.afsluttet = true;
  clearTimeout(mit.timer);
  if (hemmelighed === mit) hemmelighed = null;
  if (pause) hemmeligPauseTil = Date.now() + HEMMELIG.pauseMs;
  hemmeligMarkering();
  if (mit.tilstand !== 'forbereder') gendanMaerke();
  // A refusal of the keychain tool talks about saving, not about a field that was filled (the notes of the fill tool are reused for the shared reasons).
  if (mit.art === 'noeglering' && svar && svar.ok !== true && typeof svar.error === 'string') {
    svar = { ...svar, note: NOEGLERI_UDV_NOTER[svar.error] || String(svar.note || '').replace('Nothing was filled.', 'Nothing was saved.') };
  }
  // The value is held until the request ends, by any end. Only the person's tap hands it on: that answer is marked `__forsegl: true`, and here the
  // marker becomes the value for the bridge page to seal. Every other end drops it.
  const vaerdi = mit.vaerdi;
  mit.vaerdi = null;
  if (svar && svar.__forsegl) svar = vaerdi ? { ...svar, __forsegl: { vaerdi } } : { ok: false, error: 'secret-failed', sent: false };
  mit.loes(svar);
  if (mit.art === 'basic-auth') basicSluk(mit.tabId);   // raekke 2.4, T8: Fetch slukkes efter Chromes svar (continueWithAuth), aldrig foer
  return true;
}
const hemmeligSvarFraKode = (kode, ekstra = {}) => hemmeligFejl(kode, { sent: false, ...ekstra });

// The call itself (dispatch cases 'fill_secret' and 'secret_to_keychain'; `art` is 'udfyld' or 'noeglering'). Takes the one slot at once, prepares the
// card, and answers when the request ends. The keychain call has no reason: its card shows the keychain name and the first and last characters instead.
function hemmeligAnmod(port, kald, params, art = 'udfyld') {
  const noegleri = art === 'noeglering';
  const selector = typeof params?.selector === 'string' ? params.selector.trim() : '';
  const grund = noegleri ? '' : hemmeligTekst(params?.reason, HEMMELIG_MAKS.grund);
  if (!selector || selector.length > HEMMELIG_MAKS.selector || (!noegleri && !grund)) return Promise.resolve(hemmeligFejl('invalid-argument'));
  if (parseSelector(selector).type !== 'css') return Promise.resolve(hemmeligFejl('css-selector-only'));
  // The names are checked here as well as at the server: an extension that is told something else by a program that is not this server shows no card.
  if (noegleri) {
    if (typeof params?.service !== 'string' || typeof params?.account !== 'string' || !NOEGLERI_NAVN.test(params.service) || !NOEGLERI_NAVN.test(params.account)) {
      return Promise.resolve(hemmeligFejl('invalid-keychain-name', { note: NOEGLERI_UDV_NOTER['invalid-keychain-name'] }));
    }
    if (params.exists !== 'none' && params.exists !== 'ours') return Promise.resolve(hemmeligFejl('invalid-argument', { note: NOEGLERI_UDV_NOTER['invalid-argument'] }));
  }
  const nu = Date.now();
  if (nu < hemmeligPauseTil) return Promise.resolve(hemmeligFejl('secret-paused', { retry_after_seconds: Math.max(1, Math.ceil((hemmeligPauseTil - nu) / 1000)) }));
  if (hemmelighed) return Promise.resolve(hemmeligFejl('secret-busy'));
  const mit = { id: nytHemmeligId(), art, tilstand: 'forbereder', afsluttet: false, port, gen: kald?.gen ?? null, tabId: null, dokId: null, origin: null,
    felt: null, type: null, grund, oprettet: nu, udloeb: 0, spaerretIndtil: 0, timer: null, loes: null,
    vaerdi: null, service: noegleri ? params.service : null, konto: noegleri ? params.account : null, findes: noegleri ? params.exists : null, visning: '', laengde: 0 };
  const svar = new Promise((r) => { mit.loes = r; });
  hemmelighed = mit;   // the slot is taken before the first await: two calls cannot both pass the check above
  (async () => {
    const fejl = (kode, ekstra) => afsluttHemmelig(mit, hemmeligSvarFraKode(kode, ekstra));
    // The marks of a worker that was restarted (or an extension that was reloaded) must be back before they are looked at. If the store does not
    // answer, the marks are unknown, and the request is refused (round 3, R3).
    if (!(await hemmeligLaesLager())) return fejl('document-unknown');
    const tab = await getSessionTab(port);
    if (mit.afsluttet) return;
    if (!tab || typeof tab.id !== 'number') return fejl('page-not-supported');
    // A recording of this tab would film the card's result and the field (round 2, N4): nothing is asked while one runs here.
    if (hemmeligOptagelseHer(port, tab.id)) return fejl('recording-active');
    const dok = await hovedDokument(tab.id);
    if (mit.afsluttet) return;
    if (!dok) return fejl('document-unknown');
    if (!dok.origin) return fejl('page-not-supported');
    await hemmeligAabnerMaerke(tab.id);   // round 3, R1x: a tab joined to this one by an opener link may carry a mark
    if (mit.afsluttet) return;
    const urent = hemmeligAgentKodeBrugt(tab.id, dok.id);
    if (urent) return fejl(urent[0], urent[1]);
    // The field is looked up in the page's own document only (frame 0): a frame, from this or another origin, is never searched.
    let fundet = null;
    try {
      const [r] = await indsproejt({ target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED', func: noegleri ? noegleriFelt : hemmeligtFelt,
        args: noegleri ? ['find', selector, mit.id, null] : ['find', selector, mit.id, null, null] });
      fundet = r ? r.result : null;
    } catch { fundet = null; }
    if (mit.afsluttet) return;
    if (!fundet || fundet.fejl === 'not-found') return fejl('element-not-found');
    if (fundet.fejl === 'invalid-selector') return fejl('invalid-selector');
    if (fundet.fejl === 'field-split') return fejl('field-split');
    if (fundet.fejl || !fundet.fakta) return fejl('element-not-found');
    const afvist = noegleri ? vurderNoegleriFelt(fundet.fakta) : vurderHemmeligtFelt(fundet.fakta);
    if (afvist) return fejl(afvist);
    // The keychain tool reads the value NOW, once, from the element that was vetted (the facts must still be the same), before anything is shown.
    let laest = null;
    if (noegleri) {
      try {
        const [r] = await indsproejt({ target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED', func: noegleriFelt, args: ['laes', null, mit.id, { ...fundet.fakta, origin: dok.origin }] });
        laest = r ? r.result : null;
      } catch { laest = null; }
      if (mit.afsluttet) return;
      if (!laest || laest.fejl) return fejl('secret-page-changed');
      const vfejl = noegleriVaerdiFejl(laest.vaerdi);
      if (vfejl) return fejl(vfejl);
    }
    // The document must still be the same one, and the page's own idea of its origin the one Chrome reported.
    await hemmeligAabnerMaerke(tab.id);   // round 3, R1x: the last look at the tabs joined to this one; it comes before the last waits, so that the sync look below is the last thing before the lock
    if (mit.afsluttet) return;
    const igen = await hovedDokument(tab.id);
    if (mit.afsluttet) return;
    if (!igen || igen.id !== dok.id || igen.origin !== dok.origin || fundet.origin !== dok.origin) return fejl('secret-page-changed');
    if (hemmeligOptagelseHer(port, tab.id)) return fejl('recording-active');   // one may have started while the field was looked up
    // Round 2, R1: the same look at the agent's own code again, as late as it can be (no wait between here and the lock below). A script that was sent while the
    // field was looked up, or the value read, has marked the document by now, and what was read may not be what the page showed.
    const urentIgen = hemmeligAgentKodeBrugt(tab.id, dok.id);
    if (urentIgen) return fejl(urentIgen[0], urentIgen[1]);
    Object.assign(mit, { tabId: tab.id, dokId: dok.id, origin: dok.origin, type: fundet.fakta.type,
      felt: hemmeligTekst(fundet.fakta.label, HEMMELIG_MAKS.felt) || fundet.fakta.type });
    mit.forventet = { type: fundet.fakta.type, label: fundet.fakta.label, origin: dok.origin };
    if (noegleri) {
      // A label that holds the value, or a part of it (a page that puts the key in aria-label, or «Secret key sk_live_...»), is not shown and not
      // answered: the card names the kind of element instead (round 2, F1).
      const v = laest.vaerdi;
      const navn = String(mit.felt || '');
      const etiket = noegleriEtiketBaererVaerdi(navn, v) ? '' : navn;
      mit.felt = etiket || String(fundet.fakta.type || fundet.fakta.tag).toLowerCase();
      mit.vaerdi = v;
      mit.visning = noegleriVisning(v);
      mit.laengde = [...v].length;
    }
    hemmeligTilfoej(laeseLaase, tab.id, dok.id);   // from here on, while this document is shown (design section 4)
    // Round 4, F4: the card is not shown before the lock is in the store (it is still `forbereder`, and the popup shows no card).
    const gemt = await hemmeligGemFoerKort();
    if (mit.afsluttet) return;
    if (!gemt) return fejl('document-unknown');
    const klar = Date.now();
    mit.udloeb = klar + HEMMELIG.udloebMs;
    mit.spaerretIndtil = klar + HEMMELIG.spaerreMs;
    mit.tilstand = 'klar';
    mit.timer = setTimeout(() => afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired')), HEMMELIG.udloebMs);
    hemmeligMarkering();
    malHemmeligMaerke();
  })().catch((e) => {
    // Any error before the card ends the request without a card. The text of Chrome's error is not passed on.
    afsluttHemmelig(mit, hemmeligSvarFraKode(e && e.sessionSkiftet ? 'secret-page-changed' : e && e.ingenAktiv ? 'no-active-tab' : 'document-unknown'));
  });
  return svar;
}

// Is the card still about the same tab, document and origin? If not, it is withdrawn at once.
async function hemmeligTjekDokument(mit) {
  if (!mit || mit.afsluttet || mit.tilstand === 'forbereder') return;
  const dok = await hovedDokument(mit.tabId);
  if (mit.afsluttet) return;
  if (!dok || dok.id !== mit.dokId || dok.origin !== mit.origin) afsluttHemmelig(mit, hemmeligSvarFraKode('secret-page-changed'));
}

// The popup's questions. Every one of them arrives through erFraPopup (below), and nothing here echoes a value back.
async function hemmeligPopup(msg) {
  const mit = hemmelighed;
  if (msg.op === 'status') {
    if (mit && !mit.afsluttet && mit.tilstand !== 'forbereder') {
      if (Date.now() >= mit.udloeb) afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired'));
      else if (mit.art !== 'basic-auth') await hemmeligTjekDokument(mit);   // row 2.4, T8: the tab is loading while Chrome holds the request
    }
    const nuMit = hemmelighed;
    const nu = Date.now();
    return { ok: true, nu, pauseIndtil: hemmeligPauseTil > nu ? hemmeligPauseTil : 0,
      kort: nuMit && !nuMit.afsluttet && nuMit.tilstand !== 'forbereder'
        ? nuMit.art === 'basic-auth' ? hemmeligBasicKort(nuMit) : { id: nuMit.id, origin: nuMit.origin, felt: nuMit.felt, grund: nuMit.grund, udloeb: nuMit.udloeb, spaerretIndtil: nuMit.spaerretIndtil, udfylder: nuMit.tilstand === 'udfylder' || nuMit.tilstand === 'gemmer',
          ...(nuMit.art === 'noeglering' ? { art: 'noeglering', nogle: { service: PRAEFIKS_NOEGLERI + nuMit.service, konto: nuMit.konto }, findes: nuMit.findes, visning: nuMit.visning, laengde: nuMit.laengde } : {}) }
        : null };
  }
  if (msg.op === 'afvis') {
    if (!mit || mit.afsluttet || mit.id !== msg.id || mit.tilstand === 'forbereder') return { ok: false, fejl: 'stale' };
    afsluttHemmelig(mit, hemmeligSvarFraKode('secret-refused'), { pause: true });
    return { ok: true };
  }
  if (msg.op === 'gem') {
    // «Save» / «Replace» on a keychain card: the id only, never a value (the value is the one held since before the card). A fill card has no such tap.
    if (!mit || mit.afsluttet || mit.id !== msg.id || mit.tilstand !== 'klar' || mit.art !== 'noeglering') return { ok: false, fejl: 'stale' };
    if (Date.now() >= mit.udloeb) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired')); return { ok: false, fejl: 'expired' }; }
    if (Date.now() < mit.spaerretIndtil) return { ok: false, fejl: 'too-early' };   // the card stays; the popup tries again
    mit.tilstand = 'gemmer';   // a second tap cannot start while this one runs
    await hemmeligAabnerMaerke(mit.tabId);   // round 3, R1x: a tab joined to this one by an opener link has been marked since the card was made (before the last wait, so that the sync look below is the last thing before the answer)
    if (mit.afsluttet) return { ok: false, fejl: 'closed' };
    const dok = await hovedDokument(mit.tabId);
    if (mit.afsluttet) return { ok: false, fejl: 'closed' };
    if (!dok || dok.id !== mit.dokId || dok.origin !== mit.origin) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-page-changed')); return { ok: false, fejl: 'page-changed' }; }
    const urentTryk = hemmeligUrentVedTryk(mit);   // round 2, R1: code of the agent that was sent after the card was made
    if (urentTryk) { afsluttHemmelig(mit, urentTryk); return { ok: false, fejl: 'page-changed' }; }
    afsluttHemmelig(mit, { ok: true, approved: true, field: mit.felt, origin: mit.origin, __forsegl: true });
    return { ok: true };
  }
  if (msg.op === 'udfyld' && mit && mit.art === 'basic-auth') return hemmeligBasicUdfyld(mit, msg);   // row 2.4, T8: the login goes to Chrome, not into the page
  if (msg.op === 'udfyld') {
    if (!mit || mit.afsluttet || mit.id !== msg.id || mit.tilstand !== 'klar' || mit.art === 'noeglering') return { ok: false, fejl: 'stale' };
    const v = msg.vaerdi;
    if (typeof v !== 'string' || v.length < 1 || v.length > HEMMELIG_MAKS.vaerdi) return { ok: false, fejl: 'bad-value' };
    if (Date.now() >= mit.udloeb) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired')); return { ok: false, fejl: 'expired' }; }
    if (Date.now() < mit.spaerretIndtil) return { ok: false, fejl: 'too-early' };   // the card stays; the popup tries again
    mit.tilstand = 'udfylder';   // a second Fill cannot start while this one runs
    await hemmeligAabnerMaerke(mit.tabId);   // round 3, R1x in 2.5b: as for the keychain card
    if (mit.afsluttet) return { ok: false, fejl: 'closed' };
    const dok = await hovedDokument(mit.tabId);
    if (mit.afsluttet) return { ok: false, fejl: 'closed' };
    if (!dok || dok.id !== mit.dokId || dok.origin !== mit.origin) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-page-changed')); return { ok: false, fejl: 'page-changed' }; }
    const urentTryk = hemmeligUrentVedTryk(mit);   // round 2, R1 in 2.5b: code of the agent that was sent after the card was made, before the value is typed into the page
    if (urentTryk) { afsluttHemmelig(mit, urentTryk); return { ok: false, fejl: 'page-changed' }; }
    let u = null;
    try {
      const [r] = await indsproejt({ target: { tabId: mit.tabId, frameIds: [0] }, world: 'ISOLATED', func: hemmeligtFelt,
        args: ['udfyld', null, mit.id, mit.forventet, v] });
      u = r ? r.result : null;
    } catch { u = null; }
    if (mit.afsluttet) return { ok: false, fejl: 'closed' };
    if (!u || u.fejl) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-page-changed')); return { ok: false, fejl: 'page-changed' }; }
    if (u.landede === 'empty') { afsluttHemmelig(mit, hemmeligFejl('field-rejected-value')); return { ok: false, fejl: 'rejected' }; }
    afsluttHemmelig(mit, { ok: true, filled: true, ...(u.landede === 'other' ? { differs: true } : {}), field: mit.felt, origin: mit.origin,
      note: 'The person typed the value in the extension and it was written into the field. You never see it. This tab is locked for reading until its document changes.' });
    return { ok: true };
  }
  return { ok: false, fejl: 'bad-request' };
}

// The things that end a request from outside.
function hemmeligStop() { afsluttHemmelig(hemmelighed, hemmeligFejl('paused-by-user')); }
function hemmeligForbindelseLukket(port, gen) {
  const mit = hemmelighed;
  if (mit && mit.art !== 'basic-auth' && mit.port === port && (mit.gen == null || gen == null || mit.gen === gen)) afsluttHemmelig(mit, hemmeligSvarFraKode('secret-restarted'));
}
chrome.tabs.onRemoved.addListener((tabId) => {
  if (hemmelighed && hemmelighed.tabId === tabId) afsluttHemmelig(hemmelighed, hemmeligSvarFraKode('secret-tab-closed'));
  // The tab's lock and mark end with the tab, in memory and in the store. While the stored state is unknown the tab is remembered, so that its
  // stored entry is not read back in with the rest (round 3, R3).
  if (!hemmeligTilstandLaest) hemmeligLukkedeFaner.add(tabId);
  const ledAendret = hemmeligLedLuk(tabId);   // round 4: what hung on the tab is joined directly (and again after the stored links have been read, if they were not)
  if ((laeseLaase.delete(tabId) | agentKodeDok.delete(tabId)) || ledAendret || !hemmeligTilstandLaest) hemmeligTilstandGem();
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!hemmelighed || hemmelighed.tabId !== tabId || !info || (info.status !== 'loading' && !info.url)) return;
  if (hemmelighed.art === 'basic-auth') return;   // row 2.4, T8: the tab loads while the login waits, and the challenge may come from a frame
  hemmeligTjekDokument(hemmelighed).catch(() => {});
});

// ── 1.37 (row 2.4, T8): HTTP Basic auth answered in the popup ──────────────────────────────────────────────────────────────────────────────
// Chrome sends Fetch.authRequired only where Fetch is on with handleAuthRequests (the trigger is its own part, further down;
// nothing in this block turns Fetch on). The challenge becomes a card in the same slot as 2.5's «Godkend login», with the KEY mark. The person types the
// user name and the password in the popup, and they go to Chrome in ONE call (Fetch.continueWithAuth, ProvideCredentials) and nowhere else: not to
// the agent (there is no agent call waiting on this card, and browser_ask_user is not used), not to a log, not to storage, not into the page.
// Chrome gets exactly one answer per card: Fill sends ProvideCredentials, and every other end (Refuse, expiry, Stop all agents, a closed tab, a
// detached debugger) sends CancelAuth, so the tab never hangs on a held request. A challenge that gets no card is handed back to Chrome (Default).
function hemmeligAuthSvar(tabId, requestId, authChallengeResponse) {
  try { Promise.resolve(chrome.debugger.sendCommand({ tabId }, 'Fetch.continueWithAuth', { requestId, authChallengeResponse })).catch(() => {}); } catch { /* the tab or the request is gone */ }
}
function hemmeligBasicKort(mit) {
  return { id: mit.id, art: 'basic-auth', origin: mit.origin, realm: mit.realm, udloeb: mit.udloeb, spaerretIndtil: mit.spaerretIndtil, udfylder: mit.tilstand === 'udfylder' };
}
function hemmeligBasicAuth(source, params) {
  const tabId = source && source.tabId;
  const requestId = params && params.requestId;
  const ch = params && params.authChallenge;
  if (typeof tabId !== 'number' || requestId == null || !ch || typeof ch !== 'object') return;
  const nu = Date.now();
  if (hemmelighed || nu < hemmeligPauseTil || ch.source === 'Proxy' || String(ch.scheme || '').toLowerCase() !== 'basic') {
    hemmeligAuthSvar(tabId, requestId, { response: 'Default' });   // Chrome's own login box, as without this part
    return;
  }
  const mit = { id: nytHemmeligId(), art: 'basic-auth', tilstand: 'klar', afsluttet: false, port: null, gen: null, tabId, requestId,
    origin: String(ch.origin), realm: hemmeligTekst(ch.realm, HEMMELIG_MAKS.grund), oprettet: nu,
    udloeb: nu + HEMMELIG.udloebMs, spaerretIndtil: nu + HEMMELIG.spaerreMs, timer: null, vaerdi: null, besvaret: false, loes: null };
  // No agent waits on this card, so its end carries nothing anywhere: it only answers Chrome, unless Fill already did.
  mit.loes = () => { if (!mit.besvaret) { mit.besvaret = true; hemmeligAuthSvar(mit.tabId, mit.requestId, { response: 'CancelAuth' }); } };
  hemmelighed = mit;
  mit.timer = setTimeout(() => afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired')), HEMMELIG.udloebMs);
  hemmeligMarkering();
  malHemmeligMaerke();
}
async function hemmeligBasicUdfyld(mit, msg) {
  if (mit.afsluttet || mit.id !== msg.id || mit.tilstand !== 'klar') return { ok: false, fejl: 'stale' };
  const v = msg.vaerdi;
  const u = msg.brugernavn;
  // RFC 7617, section 2: a user-id containing a colon character is invalid.
  if (typeof v !== 'string' || v.length < 1 || v.length > HEMMELIG_MAKS.vaerdi || typeof u !== 'string' || u.length > HEMMELIG_MAKS.vaerdi || u.includes(':')) return { ok: false, fejl: 'bad-value' };
  if (Date.now() >= mit.udloeb) { afsluttHemmelig(mit, hemmeligSvarFraKode('secret-expired')); return { ok: false, fejl: 'expired' }; }
  if (Date.now() < mit.spaerretIndtil) return { ok: false, fejl: 'too-early' };   // the card stays; the popup tries again
  mit.tilstand = 'udfylder';
  mit.besvaret = true;   // this is the one answer Chrome gets for the card
  let sendt = true;
  try {
    await chrome.debugger.sendCommand({ tabId: mit.tabId }, 'Fetch.continueWithAuth',
      { requestId: mit.requestId, authChallengeResponse: { response: 'ProvideCredentials', username: u, password: v } });
  } catch { sendt = false; }   // Chrome's error text is not passed on
  afsluttHemmelig(mit, null);
  return sendt ? { ok: true } : { ok: false, fejl: 'stale' };
}
chrome.debugger.onDetach.addListener((source) => {
  const mit = hemmelighed;
  if (mit && mit.art === 'basic-auth' && source && source.tabId === mit.tabId) afsluttHemmelig(mit, hemmeligSvarFraKode('secret-page-changed'));
});

// ── Raekke 2.4, T8: udloeseren for Basic auth ("opdag", prisen maalt 20/12, fund/2.4-T8-fetch-pris.md) ─────────────────────────────────────────
// Almindelige sider faar aldrig Fetch: kun Network, og kun mens browser_navigate koerer (navigerSomEjer/navigerIFanen). Svarer dokumentet 401 med
// en Basic-udfordring, slaas Fetch til med handleAuthRequests for netop den oprindelse, kun for dokumenter paa forespoergsels-trinnet (svar-trinnet
// giver ingen login-haendelse), og dokumentet hentes én gang til. Saa sender Chrome Fetch.authRequired, og kortet ovenfor tager over.
// Fetch slukkes, naar kortet er afsluttet (afsluttHemmelig), eller naar uret udloeber uden et kort for fanen. Slutningen af navigate slukker ikke Fetch.
var BASIC_UDLOESER = { utenKortMs: 10000 };
const basicFaner = new Map();   // tabId -> { origin, timer }
function basicDlArmeret(tabId) { return Boolean(download && download.armeret && download.tabId === tabId); }
function basicErBasic(headers) {
  if (!headers || typeof headers !== 'object') return false;
  for (const [navn, vaerdi] of Object.entries(headers)) {
    if (String(navn).toLowerCase() !== 'www-authenticate') continue;
    for (const linje of String(vaerdi).split('\n')) if (/^basic(\s|$)/i.test(linje.trim())) return true;
  }
  return false;
}
function basicSluk(tabId) {
  const t = basicFaner.get(tabId);
  if (!t) return;
  clearTimeout(t.timer);
  basicFaner.delete(tabId);
  fetchStyr(tabId).catch(() => {});   // en armeret download beholder sit eget moenster (fetchStyr i download-blokken)
}
function basicUr(tabId) {
  const t = basicFaner.get(tabId);
  if (!t) return;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => {
    if (basicFaner.get(tabId) !== t) return;
    t.timer = null;
    if (hemmelighed && hemmelighed.art === 'basic-auth' && hemmelighed.tabId === tabId) return;   // kortets afslutning slukker
    basicSluk(tabId);
  }, BASIC_UDLOESER.utenKortMs);
}
async function basicUdfordret(tabId, params) {
  const s = dialogFaner.get(tabId);
  const ejer = s && s.ejer;
  if (!ejer || !ejer.net || ejer.basicUdloest) return;
  if (hemmelighed !== null || Date.now() < hemmeligPauseTil || basicFaner.has(tabId)) return;
  ejer.basicUdloest = true;   // synkront, foer foerste await: hoejst én gang pr. navigate
  let origin;
  try { origin = new URL(params.response.url).origin; } catch { return; }
  if (!origin || origin === 'null') return;
  const t = { origin, timer: null };
  basicFaner.set(tabId, t);
  try {
    await fetchStyr(tabId);
  } catch {
    if (basicFaner.get(tabId) === t) basicFaner.delete(tabId);   // Chrome viser sin egen boks
    return;
  }
  if (basicFaner.get(tabId) !== t) return;   // fanen lukket imens
  try {
    Promise.resolve(chrome.debugger.sendCommand({ tabId }, 'Page.navigate', { url: params.response.url, frameId: params.frameId })).catch(() => {});
  } catch { /* forbindelsen er vaek; uret slukker */ }
  basicUr(tabId);
}
// Ingen fast lytter her (D24d): dialogKoordinator, den eneste faste debugger.onEvent-lytter, sender Network.responseReceived og Fetch.requestPaused hertil.
function basicHaendelse(source, method, params) {
  try {
    const tabId = source && source.tabId;
    if (typeof tabId !== 'number' || !params) return;
    if (method === 'Network.responseReceived') {
      const r = params.response;
      if (params.type !== 'Document' || !r || r.status !== 401 || !basicErBasic(r.headers)) return;
      basicUdfordret(tabId, params).catch(() => {});
    } else if (method === 'Fetch.requestPaused') {
      if (!basicFaner.has(tabId) || basicDlArmeret(tabId)) return;   // en download-fane: dlLytter svarer pauserne
      if (params.responseStatusCode != null || params.responseErrorReason != null) return;
      Promise.resolve(chrome.debugger.sendCommand({ tabId }, 'Fetch.continueRequest', { requestId: params.requestId })).catch(() => {});
    }
  } catch { /* intet om udfordringen logges */ }
}
chrome.tabs.onRemoved.addListener((tabId) => {
  const t = basicFaner.get(tabId);
  if (t) { clearTimeout(t.timer); basicFaner.delete(tabId); }
});

// ── Den lokale hemmelighed (1.35.1): parringen uden et menneske ─────────────────────────────────────────────────────────────────
// Offscreen-dokumentet har kun chrome.runtime (R106), saa hemmeligheden skrives og slettes her. Serveren, der koerer som samme bruger, laeser
// den i lagerets fil; den sendes aldrig paa en forbindelse. S4: lageret lukkes for indholdsscripts FOER hver skrivning. Findes kaldet ikke, eller
// fejler det, skrives intet, og broen bruger koden. Skriv og slet koeres efter hinanden, saa en sletning aldrig overhaler skrivningen foer den.
const LOKAL_NOEGLE = 'bmcpLokal';
let lokalKae = Promise.resolve();
function erLokalPost(p) {
  return !!p && typeof p === 'object'
    && typeof p.instans === 'string' && /^[0-9a-f]{16}$/.test(p.instans)
    && Number.isInteger(p.port) && p.port > 0 && p.port < 65536
    && typeof p.nonce === 'string' && /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/.test(p.nonce)
    && typeof p.hemmelighed === 'string' && /^[A-Za-z0-9_-]{43}$/.test(p.hemmelighed)
    && Number.isFinite(p.tid);
}
async function skrivLokalPost({ instans, port, nonce, hemmelighed, tid }) {
  try {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch (e) {
    console.warn('[BG] the storage could not be closed to web pages:', e?.message || e);
    return { ok: false, fejl: 'no-access-level' };
  }
  await chrome.storage.local.set({ [LOKAL_NOEGLE]: { instans, port, nonce, hemmelighed, tid } });
  return { ok: true };
}
function lokalOp(msg) {
  if (msg.op !== 'slet' && !(msg.op === 'skriv' && erLokalPost(msg.post))) return Promise.resolve({ ok: false, fejl: 'bad-request' });
  const trin = lokalKae.then(async () => {
    if (msg.op === 'skriv') return skrivLokalPost(msg.post);
    await chrome.storage.local.remove(LOKAL_NOEGLE);
    return { ok: true };
  });
  lokalKae = trin.catch(() => {});
  return trin;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'bmcp_lokal') {
    if (!erFraEgetOffscreen(sender)) { sendResponse({ ok: false, fejl: 'refused' }); return; }
    lokalOp(msg).then(sendResponse, () => sendResponse({ ok: false, fejl: 'storage-failed' }));
    return true;
  }
  if (msg.type === 'bmcp_parring') {
    if (!erFraPopup(sender)) {
      sendResponse({ ok: false, fejl: 'refused' });
      return;
    }
    const ud = parringsBesked(msg);
    if (!ud) { sendResponse({ ok: false, fejl: 'bad-request' }); return; }
    (async () => {
      // Broens dokument skal findes, for at nogen kan svare; er en opbygning i gang, ventes den ud (som ved omdoebning).
      try { await ensureOffscreen(); } catch (e) { console.warn('[BG] broen kunne ikke bygges for parringen:', e?.message || e); }
      let svar = null;
      try { svar = await chrome.runtime.sendMessage(ud); } catch { /* intet dokument lytter */ }
      sendResponse(svar && typeof svar === 'object' ? svar : { ok: false, fejl: 'no-bridge' });
    })().catch(() => sendResponse({ ok: false, fejl: 'no-bridge' }));
    return true;
  }

  // 1.37 (row 2.5b, «Godkend login»): the card in the popup. Only popup.html without a tab may ask, refuse or approve (design section 3, point 2).
  if (msg.type === 'bmcp_hemmelighed') {
    if (!erFraPopup(sender)) {
      sendResponse({ ok: false, fejl: 'refused' });
      return;
    }
    if (msg.op !== 'status' && msg.op !== 'udfyld' && msg.op !== 'afvis' && msg.op !== 'gem') { sendResponse({ ok: false, fejl: 'bad-request' }); return; }
    hemmeligPopup({ op: msg.op, id: typeof msg.id === 'string' ? msg.id : null, vaerdi: msg.vaerdi, brugernavn: msg.brugernavn })
      .then(sendResponse, () => sendResponse({ ok: false, fejl: 'internal' }));
    return true;
  }

  // 26/9: parringen er trukket tilbage i 1.30.1 - baggrunden udleverer ingen noegle.
  if (msg.type === 'mcp_command') {
    if (!erFraEgetOffscreen(sender)) {
      sendResponse({ __error: 'The command was refused: it did not come from the extension\'s own bridge page.' });
      return;
    }
    const port = msg.port;
    // R133 (Astra): kaldets ur starter HER, naar udvidelsen modtager det - foer sessionsgendannelse og adoption.
    const modtaget = Date.now();
    kommandoFraDokument(msg.gen);   // R138: en kommando fra et nyt bro-dokument goer det gamle dokuments forbindelser lukkede
    // #106: kaldets omrids (omridsVis) fjernes, foer svaret sendes; maalets navn skrives bagefter i kaldets post i loggen (logEtiket).
    // 1.37 (row 8.1): the tab guard asks tab_metrics every minute; that is not something the agent did, and it would push the person's own
    // entries out of the 50 the popup keeps. No post for it (the guard's own close_tab does get one).
    const kald = { omrids: [], logTid: msg.method === 'tab_metrics' ? null : logAction(port, msg.method), gen: msg.gen };
    // R134: agentkodens to vaerktoejer svarer altid inden for budgettet (se AGENTKODE_FRIST). Kun det foerste svar sendes.
    const vagt = AGENTKODE_METODER.has(msg.method) ? { sendt: false, lukket: false } : null;
    let svaret = false;
    const svar = (r) => { if (svaret) return; svaret = true; sendResponse(r); };
    // Restore sessions from storage (service worker may have restarted), then take over any
    // session orphaned by an unclean disconnect so navigate→click keeps hitting the same tab.
    // R138: et kald fra en lukket forbindelse koerer intet - tjekket efter hver ventetid (gendannelse, adoption), foer sessionen roeres.
    // «Stop all agents»: staar maerket, roeres hverken sessioner eller faner - heller ikke en adoption.
    let pause = null;
    const arbejde = restoreSessions()
      .then(() => pauseTilstand()).then((p) => { pause = p; })
      .then(() => (pause ? null : adoptOrphanedSession(port, msg.pid, msg.gen).catch(() => null))) // adoption is best-effort, never fatal; R139: it checks the connection itself
      .then(() => {
        if (fraLukketForbindelse(port, msg.gen)) return { ...LUKKET_SVAR };
        if (pause) return pauseSvar(pause);
        // #95 review (30/11, Opus): en session beholdt af BROWSER_MCP_KEEP_TABS ventede paa porten, og den naeste server, der
        // fik porten - ogsaa en ANDEN chat eller en partition - fik dens faner og logins. Nu: kommer kommandoen fra en anden
        // klient (anden pid, eller ingen), parkeres den beholdte session uden for porten, urort; den rette klient kan stadig
        // adoptere den (samme pid, porten ikke levende), og den nye klient faar en frisk session. Samme klient: genoptaget.
        parkerBeholdtVedFremmed(port, msg.pid);
        // Stempl pid'en ÉT sted, foer dispatch. De fem nedstroems getSession(port)-kald
        // arver den derfra, saa ingen af dem behoever at kende til pid-begrebet.
        // #95 review: en server uden feltet (aeldre end 1.35) slaar kontakten FRA - ellers arvede den et «behold».
        getSession(port, msg.pid, msg.gen, msg.keepTabs === true, msg.klient);
        return dispatch(port, msg.method, msg.params, modtaget, vagt, kald).finally(() => { logEtiket(kald); return omridsSkjul(kald); });
      });
    // 1.37 (row 2.4): a wall that comes as an error carries the session's active tab ({ tab_id, url }), so the server can name it in a
    // handover. The lookup has a short deadline and never makes the error answer fail or wait longer.
    arbejde.then((r) => svar(r)).catch(async (err) => {   // ogsaa en afvist sessionsgendannelse svares
      let fane = {};
      try { fane = await hemmeligSkjulSide(port, await faneFelter(sessions.get(port)?.activeTabId, 300)); } catch { fane = {}; }
      svar({ __error: err.message || String(err), ...fane });
    });
    kommandoStart();   // 28/11: en ventende butiksopdatering genindlaeser kun udvidelsen, naar ingen kommando koerer
    arbejde.then(kommandoSlut, kommandoSlut);
    if (vagt) {
      const ur = setTimeout(() => {
        vagt.lukket = true;
        svar(vagt.sendt
          ? { __error: 'The code was sent to the page, but no answer came back within the call\'s time. It MAY already have run. ' +
              'It is not repeated automatically - call again only if it is safe to run twice.' }
          : { ok: false, error: 'call-timeout', sent: false, retry: true,
              note: 'Nothing was run; the call ran out of time before the code could be sent. Call again.' });
      }, Math.max(0, agentKodeSlut(modtaget) - Date.now()));
      arbejde.catch(() => {}).then(() => clearTimeout(ur));
    }
    return true; // async response
  }

  if (msg.type === 'session_disconnect') {
    forbindelsenLukket(msg.port, msg.gen);
    releaseSession(msg.port, msg.gen);
    hemmeligForbindelseLukket(msg.port, msg.gen);   // 1.37: a card for this connection ends (secret-restarted)
    return;
  }

  // 1.31 (#58): popuppen viser installationens id og betegnelse og kan omdoebe den. `kode` (1.35.1) er til broen: se BAGGRUND_KODE.
  if (msg.type === 'bmcp_identitet') {
    installationsIdentitet()
      .then(({ instans, profil }) => sendResponse({ ok: true, instance: instans, profile: profil, kode: BAGGRUND_KODE }))
      .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
    return true;
  }
  if (msg.type === 'bmcp_saet_profil') {
    saetProfil(msg.profile)
      .then(sendResponse)
      .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
    return true;
  }

  if (msg.type === 'reconnect') {
    // FEJL RETTET 19/8: der var ingen fangst her. Lykkedes closeDocument()
    // men fejlede ensureOffscreen() — fx fordi dokumentet stadig var ved at
    // lukke — blev afvisningen slugt, og extensionen stod tilbage UDEN
    // offscreen-dokument. Ingen WebSocket, ingen genopretning, og kun en
    // manuel genindlaesning kunne redde den.
    // 26/9: luk og byg gaar gennem koeen (genbygOffscreen) - se ensureOffscreen.
    (async () => {
      // Fejler det, tager hjerteslags-alarmen den inden for et minut - men kun fordi vi
      // IKKE lader fejlen forsvinde.
      try {
        await genbygOffscreen();
      } catch (e) {
        console.error('[BG] kunne ikke genskabe offscreen:', e?.message || e);
        setTimeout(() => ensureOffscreen().catch(console.error), 2000);
      }
    })();
    return;
  }

  if (msg.type === 'ws_status') {
    const count = msg.count || (msg.connected ? 1 : 0);
    parringVenter = Number(msg.venter) || 0;
    chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
    if (malPauseMaerke()) { /* «Stop all agents» staar: ikonet viser det, ikke antallet */ } else
    if (malHemmeligMaerke()) { /* 1.37: a secret waits for the person: KEY on the icon */ } else
    if (malOptagelsesMaerke()) { /* #133: en optagelse koerer: REC, medmindre et spoergsmaal (!) staar */ } else
    if (malParringsMaerke(count)) { /* en parring venter paa en kode og ingen forbindelse er bevist: PAIR i stedet for antallet */ } else
    if (count > 0) {
      chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
    }
    if ((parringVenter <= 0 || count > 0) && parringsTitelSat) {
      parringsTitelSat = false;
      try { if (!pausetNu) chrome.action.setTitle({ title: '' }); } catch { /* intet ikon i proever */ }
    }
    broensPorte = new Set((msg.ports || []).map(Number));   // R141: synkront, foer lagret skrives
    chrome.storage.local.set({
      mcpConnected: msg.connected,
      mcpCount: count,
      mcpVenter: parringVenter,   // 1.35 (#188): hvor mange forbindelser venter paa en parringskode (popuppen opdaterer sig paa den)
      mcpPorts: msg.ports || [],
    });
    return;
  }
});

// ── ask_user: the wait lives in the background, not in the page ────────────
//
// MEASURED 2026-10-08: the prompt used to be a Promise inside the page. "Please log in, then
// click Done" is the common case - and submitting the login form navigates the page. The
// prompt vanished with the old document, executeScript rejected, and the agent got an error
// for the very step it had asked the user to do. Now the page only draws the prompt and
// messages the answer back; the background owns the wait and redraws the prompt on every new
// document in the tab until it is answered, skipped, timed out or the tab is closed.
const pendingAsks = new Map(); // askId -> { tabId, spec, finish }
let lastAskPosition = null;    // where the user last dragged the floating card

// Runs in the page's ISOLATED world. It is serialized by executeScript, so it must not use
// anything from the service worker's scope.
function renderAskPrompt(spec, replay) {
  // R51 (Astra): en tegning, der allerede var planlagt, kunne lande paa et dokument fra et andet origin. En prompt med
  // felter tegnes kun paa det origin, den blev stillet paa.
  if (spec.origin) {
    const her = location.protocol === 'file:' ? 'file://' + location.host + location.pathname
      : (/^https?:$/.test(location.protocol) ? new URL(location.href).origin : null);
    if (her !== spec.origin) return;
  }
  // R48 (Astra og Opus, MAALT): siden kunne saette data-closed og saa fjerne prompten, saa den aldrig kom igen, og
  // en falsk vaert med samme data-ask-id fik en gentegning til at springe over. Hvilke prompter vi har tegnet, og om
  // de er lukket, staar nu i udvidelsens egen (ISOLATED) verden, som siden ikke kan se - ikke i DOM'en.
  const reg = (globalThis.__a360Asks ||= new Map());
  const prior = reg.get(spec.askId);
  if (prior && prior.host.isConnected) return;
  for (const [id, other] of reg) if (id !== spec.askId) other.close();
  const send = (msg) => chrome.runtime.sendMessage({ ...msg, askId: spec.askId }).catch(() => {});
  // Sidens egen frist (R48, Opus: efter et workerstop stod en foraeldreloes prompt tilbage efter fristen).
  if (Number.isFinite(spec.deadline) && spec.deadline <= Date.now()) return;

  // Notification sound — short pleasant chime. Not again when the prompt is redrawn after a
  // navigation: the user is already looking at it.
  if (!replay) {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 880;
      osc.type = 'sine';
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
      // Second tone (higher, pleasant ding-dong)
      setTimeout(() => {
        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.connect(gain2);
        gain2.connect(ctx.destination);
        osc2.frequency.value = 1320;
        osc2.type = 'sine';
        gain2.gain.setValueAtTime(0.2, ctx.currentTime);
        gain2.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
        osc2.start(ctx.currentTime);
        osc2.stop(ctx.currentTime + 0.3);
      }, 150);
    } catch {}
  }

  // The prompt lives in a CLOSED shadow root on a host element. The page's own
  // scripts get no reference into it, so they cannot read the field values or press the
  // buttons, and the page's CSS cannot restyle it. It is NOT keyboard isolation: keydown and
  // input events still pass the page's capture listeners on window and document, also in a
  // password field (measured in Chrome 154, R48), so the page can see what is typed. A secret
  // that does not belong to this page must not be asked for here.
  const host = document.createElement('div');
  host.id = 'a360-overlay';
  host.dataset.askId = spec.askId;
  // A zero-size box at the viewport's corner: the card and the dialog inside are position:fixed,
  // so the host only has to exist. Spelled out, because as a popover (below) the browser's own
  // [popover] style would otherwise centre it, give it a border and padding, and clip it.
  host.style.cssText = 'all:initial;display:block;position:fixed;top:0;left:0;width:0;height:0;margin:0;padding:0;border:0;overflow:visible';
  const hostStyle = host.style.cssText;
  // MEASURED 2026-10-22 (login.yahoo.com, app passwords; test page in temp/ask-user-repro): the
  // card sat on the page, but Done could not be clicked, and the call ran to its timeout. Three
  // ways a page shuts the prompt out without touching it, all three measured in Chrome:
  //  - a modal that marks the rest of the page inert. Yahoo's Ariakit dialog sets
  //    element.inert = true on every <body> child that is there when it opens - the prompt
  //    was drawn first, on DOMContentLoaded, and got it too. A click went to the backdrop.
  //  - a native <dialog> opened with showModal(): everything outside it is inert, with no
  //    attribute to take off.
  //  - an element in the top layer (a popover, a modal dialog) is drawn over any z-index.
  // So the prompt lives in the top layer itself, moves inside the page's open modal dialog (the
  // only part of the page a modal leaves alive), and takes inert off its own host.
  const topLayer = typeof host.showPopover === 'function';
  if (topLayer) host.popover = 'manual';
  const root = host.attachShadow({ mode: 'closed' });
  // Keystrokes in the prompt would still bubble out of the shadow root to the
  // page's document listeners. Stop them at the host.
  for (const type of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput']) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  const style = document.createElement('style');
  style.textContent = `
    @keyframes a360-fade-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes a360-slide-up { from { opacity: 0; transform: translateY(30px) scale(0.95); } to { opacity: 1; transform: translateY(0) scale(1); } }
    /* MEASURED 2026-10-22: a page rule "::backdrop { background: ... }" (sites style their dialogs
       that way) also tints the backdrop of the prompt's popover, over the whole page. An !important
       declaration from the shadow tree beats the page's, even the page's own !important. */
    :host::backdrop { background: transparent !important; }
  `;
  root.appendChild(style);

  const card = document.createElement('div');
  const anim = replay ? '' : 'animation:a360-slide-up 0.4s ease-out;';
  if (spec.hasFields) {
    // Asking for values: a modal is right, the answer goes to the agent, not the page.
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.6);z-index:2147483647;display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,sans-serif;' + (replay ? '' : 'animation:a360-fade-in 0.3s ease-out');
    card.style.cssText = 'background:#1e293b;border-radius:12px;padding:24px;max-width:420px;width:90%;color:#e2e8f0;box-shadow:0 20px 60px rgba(0,0,0,0.5);' + anim;
    overlay.appendChild(card);
    root.appendChild(overlay);
  } else {
    // Asking the user to act ON the page (log in, solve a CAPTCHA): a full-screen modal
    // covered the very form they had to fill in. A small card bottom-left instead - not
    // bottom-right, where OS notifications appear - that can be dragged out of the way.
    card.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483647;box-sizing:border-box;width:320px;max-width:calc(100vw - 32px);background:#1e293b;border-radius:12px;padding:16px;color:#e2e8f0;box-shadow:0 12px 40px rgba(0,0,0,0.45);font-family:-apple-system,BlinkMacSystemFont,sans-serif;' + anim;
    root.appendChild(card);
  }

  const h = document.createElement('div');
  h.style.cssText = 'font-size:14px;font-weight:600;color:#3b82f6;margin-bottom:4px';
  const title = spec.title;
  h.textContent = title || 'Agent360 - Action Required';
  card.appendChild(h);
  const badge = document.createElement('div');
  badge.style.cssText = 'font-size:10px;color:#94a3b8;margin-bottom:12px';
  badge.textContent = spec.sessionLabel;
  card.appendChild(badge);
  const msg = document.createElement('div');
  msg.style.cssText = 'font-size:13px;color:#cbd5e1;margin-bottom:16px;line-height:1.5';
  msg.textContent = spec.message;
  card.appendChild(msg);
  const inputs = {};
  if (spec.hasFields) {
    spec.fields.forEach(f => {
      const label = document.createElement('label');
      label.style.cssText = 'display:block;font-size:11px;color:#94a3b8;margin-bottom:4px;margin-top:8px';
      label.textContent = f.label || f.name;
      card.appendChild(label);
      const input = document.createElement('input');
      input.type = f.type || 'text';
      input.placeholder = f.label || f.name;
      input.style.cssText = 'width:100%;padding:8px 10px;background:#0f172a;border:1px solid #334155;border-radius:6px;color:#e2e8f0;font-size:13px;outline:none;box-sizing:border-box';
      input.addEventListener('focus', () => input.style.borderColor = '#3b82f6');
      input.addEventListener('blur', () => input.style.borderColor = '#334155');
      card.appendChild(input);
      inputs[f.name] = input;
    });
  }
  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;margin-top:16px';
  const doneBtn = document.createElement('button');
  doneBtn.textContent = spec.hasFields ? 'Submit' : '✓ Done';
  doneBtn.style.cssText = 'flex:1;padding:10px;background:#3b82f6;color:white;border:none;border-radius:6px;font-size:13px;cursor:pointer;font-weight:500';
  let closed = false;
  let observer = null;
  let guard = null;
  let onTopLayerChange = null;
  const close = () => {
    closed = true;
    if (observer) observer.disconnect();
    if (guard) guard.disconnect();
    if (onTopLayerChange) {
      window.removeEventListener('toggle', onTopLayerChange, true);
      window.removeEventListener('close', onTopLayerChange, true);
    }
    host.remove();
    reg.delete(spec.askId);
  };
  reg.set(spec.askId, { host, close });
  const answer = (action) => {
    if (closed) return;
    const values = {};
    if (action === 'done') Object.entries(inputs).forEach(([k, el]) => values[k] = el.value);
    close();
    send({ type: 'ask_user_answer', action, values });
  };
  // Only a real click or keypress counts. A synthetic event dispatched by the
  // page (isTrusted false) must never answer on the user's behalf.
  doneBtn.addEventListener('click', (e) => { if (e.isTrusted) answer('done'); });
  const skipBtn = document.createElement('button');
  skipBtn.textContent = '✗ Skip';
  skipBtn.style.cssText = 'flex:1;padding:10px;background:#334155;color:#94a3b8;border:none;border-radius:6px;font-size:13px;cursor:pointer';
  skipBtn.addEventListener('click', (e) => { if (e.isTrusted) answer('skip'); });
  btnRow.appendChild(doneBtn);
  btnRow.appendChild(skipBtn);
  card.appendChild(btnRow);
  card.addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter') answer('done'); });
  // The last modal dialog the page has open, in document order. Nested modals are nearly always
  // opened later and placed later; when they are not, the prompt lands in one that is blocked.
  // :modal is Chrome 105+. Where the selector is unknown it throws, and an unguarded query would stop the
  // prompt from being drawn at all - so no page modal is the answer there.
  const blockingModal = () => {
    let open;
    try { open = document.querySelectorAll('dialog:modal'); } catch { return null; }
    return open.length ? open[open.length - 1] : null;
  };
  // Showing the popover again puts it last in the top layer, above whatever the page opened since.
  // Hiding it moves focus out of a field the user is typing in, so put focus back.
  const raise = () => {
    if (!topLayer || closed || !host.isConnected) return;
    const typing = root.activeElement;
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch {}
    if (typing && typing.isConnected && root.activeElement !== typing) typing.focus();
  };
  const mount = () => {
    const parent = blockingModal() || document.body || document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
    raise();
  };
  mount();
  // A page that answers every raise by raising its own element again (or a second script doing what this one
  // does) would make the two loop. Like the two guards below: after 20 re-raises in 2 s the prompt gives up,
  // and the background is told.
  let raises = [];
  const reraise = () => {
    if (closed) return;
    const nu = Date.now();
    raises = raises.filter((t) => nu - t < 2000);
    raises.push(nu);
    if (raises.length > 20) {
      close();
      send({ type: 'ask_user_lost' });
      return;
    }
    mount();
  };
  // The page opened or closed a dialog or a popover. Our own toggles (raise) are not news. Neither is a <details> opening or
  // closing (it fires toggle too, and never covers the card), nor a popover closing: it uncovers the card. Only a popover
  // that opens can cover it, and a dialog that opens or closes moves the card in or out. Counting the rest ended the
  // question with removed_by_page on pages with tooltip popovers or an "Expand all" (1.34 review, 19/11).
  onTopLayerChange = (e) => {
    if (closed || e.target === host) return;
    const t = e.target;
    if (t && t.nodeName === 'DETAILS') return;
    if (e.type === 'toggle' && !(t && t.nodeName === 'DIALOG') && e.newState !== 'open') return;
    reraise();
  };
  window.addEventListener('toggle', onTopLayerChange, true);
  window.addEventListener('close', onTopLayerChange, true);
  // Take back what a modal does to the rest of the page: inert, and - where inert is missing -
  // aria-hidden and a style with pointer-events:none. A page that puts it back every time (or a
  // second script fighting this one) would make the two loop; after 20 in 2 s the prompt gives
  // up the same way as when the page keeps removing it.
  let unblocks = [];
  guard = new MutationObserver(() => {
    if (closed) return;
    if (!host.inert && !host.hasAttribute('aria-hidden') && host.style.cssText === hostStyle) return;
    const nu = Date.now();
    unblocks = unblocks.filter((t) => nu - t < 2000);
    unblocks.push(nu);
    if (unblocks.length > 20) {
      close();
      send({ type: 'ask_user_lost' });
      return;
    }
    host.inert = false;
    host.removeAttribute('aria-hidden');
    host.style.cssText = hostStyle;
  });
  guard.observe(host, { attributes: true, attributeFilter: ['inert', 'aria-hidden', 'style'] });
  // MEASURED 2026-10-08: Chrome's JSON viewer rebuilds <body> by script after
  // DOMContentLoaded, and the prompt went with it - the form had posted to a JSON endpoint.
  // Pages that re-render their whole body do the same. Put the prompt back until it is
  // answered or the background erases it - but at most 20 times within 2 s. R48 (Opus, MAALT): a
  // page that removes the prompt every time it comes back made the two observers chase each
  // other, 633,333 removals in 2 s with the tab frozen. R51 (Opus, MAALT): a cap over the whole
  // life of the prompt also stopped a page that only rewrites its body every 300 ms. After the
  // 21st put-back within 2 s the prompt stays gone, and the background is told.
  let reinserts = [];
  observer = new MutationObserver((records) => {
    if (closed) return;
    if (host.isConnected) {
      // A dialog's open attribute changed. Chrome before 132 fires no toggle event for a dialog. A <details> has an open
      // attribute too, and does not count (see onTopLayerChange).
      if (records.some((r) => r.type === 'attributes' && r.target && r.target.nodeName === 'DIALOG')) reraise();
      return;
    }
    const nu = Date.now();
    reinserts = reinserts.filter((t) => nu - t < 2000);
    reinserts.push(nu);
    if (reinserts.length > 20) {
      close();
      send({ type: 'ask_user_lost' });
      return;
    }
    mount();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  if (Number.isFinite(spec.deadline)) setTimeout(close, Math.max(0, spec.deadline - Date.now()));

  if (!spec.hasFields) {
    // The whole card drags, except its buttons and inputs. A grip bar on top, a grab
    // cursor and a highlighted border say so. The position is kept in the viewport and sent
    // to the background, so the card comes back where the user put it after a navigation.
    const place = (x, y) => {
      const maxX = Math.max(0, window.innerWidth - card.offsetWidth);
      const maxY = Math.max(0, window.innerHeight - card.offsetHeight);
      card.style.left = Math.min(Math.max(0, x), maxX) + 'px';
      card.style.top = Math.min(Math.max(0, y), maxY) + 'px';
      card.style.bottom = 'auto';
    };
    const grip = document.createElement('div');
    grip.title = 'Drag to move';
    grip.style.cssText = 'width:40px;height:5px;border-radius:3px;background:#475569;margin:-6px auto 10px';
    card.prepend(grip);
    card.style.border = '1px solid #334155';
    card.style.cursor = 'grab';
    card.style.userSelect = 'none';
    for (const b of [doneBtn, skipBtn]) b.style.cursor = 'pointer';
    const hot = (on) => {
      card.style.borderColor = on ? '#3b82f6' : '#334155';
      grip.style.background = on ? '#3b82f6' : '#475569';
    };
    card.addEventListener('pointerenter', () => hot(true));
    card.addEventListener('pointerleave', () => { if (!drag) hot(false); });
    if (spec.position) place(spec.position.left, spec.position.top);
    let drag = null;
    card.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted || e.button !== 0) return;
      if (e.composedPath().some((el) => el instanceof HTMLButtonElement || el instanceof HTMLInputElement)) return;
      const r = card.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      card.setPointerCapture(e.pointerId);
      card.style.cursor = 'grabbing';
      e.preventDefault();
    });
    card.addEventListener('pointermove', (e) => { if (drag) place(e.clientX - drag.dx, e.clientY - drag.dy); });
    const drop = () => {
      if (!drag) return;
      drag = null;
      card.style.cursor = 'grab';
      if (!card.matches(':hover')) hot(false);
      const r = card.getBoundingClientRect();
      send({ type: 'ask_user_moved', left: Math.round(r.left), top: Math.round(r.top) });
    };
    card.addEventListener('pointerup', drop);
    card.addEventListener('pointercancel', drop);
  }

  const firstInput = Object.values(inputs)[0];
  if (firstInput) setTimeout(() => firstInput.focus(), 100);
}

function drawAskPrompt(ask, replay) {
  return indsproejt({
    target: { tabId: ask.tabId },
    func: renderAskPrompt,
    args: [{ ...ask.spec, position: lastAskPosition }, Boolean(replay)],
    world: 'ISOLATED',
  });
}

function eraseAskPrompt(tabId, askId) {
  return indsproejt({
    target: { tabId },
    func: (id) => {
      const reg = globalThis.__a360Asks;
      const ask = reg && reg.get(id);
      if (ask) ask.close();
    },
    args: [askId],
    world: 'ISOLATED',
  }).catch(() => {});
}

// A new document in the tab (the login form submitted, a redirect) wiped the prompt with
// the old one. Draw it again - as soon as the DOM is there, and once more when the page has
// loaded, in case a script replaced the document in between. A prompt already on the page
// is left alone, so the second draw is a no-op when the first one held.
// R48 (Opus, MAALT ende-til-ende): en prompt med felter blev tegnet igen paa et FREMMED origin efter en navigation;
// dets capture-lyttere fik koden, og svaret derfra blev godtaget som svar til den foerste side. En prompt med felter
// hoerer nu til sit origin: skifter fanen origin, slutter kaldet med action 'navigated'. En prompt uden felter
// foelger med, for et SSO-login skifter netop origin.
// Kun et http(s)-origin kan baere en binding. R51 (Astra, MAALT): en tom tab.url gav origin null, og saa slog
// begge kontroller fra, fordi de begyndte med `if (ask.origin && ...)` - et svar fra et fremmed origin blev godtaget.
// R51 (Opus, MAALT i Chrome): bindingen sammenligner ADRESSENS origin, ikke dokumentets. En side med CSP
// `sandbox` (fx raw.githubusercontent.com) har et opakt origin, og Chrome saetter sender.origin til "null" - svaret
// blev tabt, og agenten fik timeout, selvom brugeren havde svaret. En lokal fil faar sin egen binding, "file://".
// R52 (Astra, MAALT): en faelles binding "file://" lod en prompt med felter foelge med fra én lokal fil til en hvilken
// som helst anden. En lokal fil binder nu til sin egen adresse (vaert og sti, uden ? og #).
function askOrigin(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'file:') return 'file://' + u.host + u.pathname;
    return /^https?:$/.test(u.protocol) ? u.origin : null;
  } catch { return null; }
}

function redrawAskPrompts({ tabId, frameId, url }) {
  if (frameId !== 0) return;
  for (const ask of [...pendingAsks.values()]) {
    if (ask.tabId !== tabId) continue;
    if (ask.spec.hasFields && askOrigin(url) !== ask.origin) {
      ask.finish({ acknowledged: false, action: 'navigated', values: {} });
      continue;
    }
    drawAskPrompt(ask, true).catch(() => {});
  }
}
chrome.webNavigation.onDOMContentLoaded.addListener(redrawAskPrompts);
chrome.webNavigation.onCompleted.addListener(redrawAskPrompts);

chrome.tabs.onRemoved.addListener((tabId) => {
  for (const ask of [...pendingAsks.values()]) {
    if (ask.tabId === tabId) ask.finish({ acknowledged: false, action: 'tab_closed', values: {} });
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'ask_user_answer' && msg?.type !== 'ask_user_moved' && msg?.type !== 'ask_user_lost') return;
  const ask = pendingAsks.get(msg.askId);
  // Only the prompt we drew, in the tab we drew it in - and for a prompt with fields, on the
  // origin it was asked on - can answer it.
  if (!ask || sender.id !== chrome.runtime.id || sender.tab?.id !== ask.tabId) return;
  if (ask.spec.hasFields && (!ask.origin || askOrigin(sender.url) !== ask.origin)) return;
  if (msg.type === 'ask_user_lost') {
    ask.finish({ acknowledged: false, action: 'removed_by_page', values: {} });
    return;
  }
  if (msg.type === 'ask_user_moved') {
    if (Number.isFinite(msg.left) && Number.isFinite(msg.top)) lastAskPosition = { left: msg.left, top: msg.top };
    return;
  }
  const values = {};
  if (msg.action === 'done') {
    for (const f of ask.spec.fields) values[f.name] = String(msg.values?.[f.name] ?? '');
  }
  ask.finish({ acknowledged: true, action: msg.action === 'done' ? 'done' : 'skip', values });
});

// ── OAuth Popup Interception ─────────────────────────────────────────────────

const OAUTH_DOMAINS = ['accounts.google.com', 'login.microsoftonline.com', 'github.com/login/oauth', 'slack.com/oauth', 'app.hubspot.com/oauth'];

// MAALT 10/9, reproduceret i selen: her stod kun `lastCreatedTabId = tab.id` — sat paa
// HVER onCreated, ogsaa naar brugeren selv trykker Cmd+T eller aabner sin netbank.
// `get_new_tab` adopterede den saa ind i agentens session, hvorefter skaermbillede,
// sidetekst og localStorage af BRUGERENS fane var lovligt. Reproduktionen: bruger aabner
// brugerens-netbank.example -> get_new_tab svarer med den -> fanen staar i tabIds.
//
// En ny fane hoerer til en session naar den er aabnet FRA en af dens faner (klik paa et
// link med target=_blank, en OAuth-popup). Det staar i openerTabId. Er der ingen opener,
// var det brugeren, og saa er den ikke vores.
// 1.35 (#89): `lastCreatedTabId` var den SENESTE fane i hele Chrome, uden forbindelse til agentens klik. Kom sidens fane et oejeblik
// efter klikket, fik agenten en gammel fane (med ok-lignende felter) eller «Tab no longer exists». Nu huskes nye faner pr. session
// med det input-nummer, sessionen havde, da fanen blev aabnet; get_new_tab svarer kun med en fane fra sessionens egne faner siden
// dens sidste input, venter ellers kort og siger no-new-tab-yet. Ejeren afgoeres, mens aabneren stadig staar i sin session
// (11/9, Astra R5 F9: en popup hvis aabner lukkes bagefter, er stadig sessionens).
// R184 (Opus, MAALT i selen): noeglet paa sessions-OBJEKTET, ikke porten. Porten overlever sessionen - en anden chat eller partition
// kan faa den efter en frigivelse og ville saa arve de ikke-afhentede faner, og en adoption flytter sessionen til en ny port, saa
// chatten mistede sin egen popup. Input-taelleren ligger paa sessionen af samme grund.
const nyeFaner = new Map();   // fane-id -> { session, input }
const INPUT_METODER = new Set(['click', 'click_xy', 'double_click', 'press_key', 'execute_script', 'select_option', 'select_frame', 'set_combobox']);
function erInput(metode) { return INPUT_METODER.has(metode); }
function noterInput(port) { const s = sessions.get(port); if (s) s.inputNr = (s.inputNr || 0) + 1; }
// R184 (Opus, LAEST i Chromium tab_strip_model.cc): Cmd+T og plus-knappen arver den AKTIVE fane som aabner. Er agentens fane aktiv,
// blev brugerens nye fane ellers sessionens. En side kan ikke selv aabne chrome://newtab.
const erNyFaneSide = (url) => /^(chrome|edge|brave):\/\/(newtab|new-tab-page)\b/i.test(String(url || ''));

chrome.tabs.onCreated.addListener(async (tab) => {
  let ejer = null;
  if (tab.openerTabId != null) {
    for (const [p, s] of sessions) { if (s.tabIds.has(tab.openerTabId)) { ejer = p; break; } }
  }
  if (ejer != null && !erNyFaneSide(tab.pendingUrl || tab.url)) {
    const s = sessions.get(ejer);
    nyeFaner.set(tab.id, { session: s, input: s.inputNr || 0 });
    if (nyeFaner.size > 500) nyeFaner.delete(nyeFaner.keys().next().value);
  }

  // Auto-claim OAuth popups for the session that opened them
  if (tab.pendingUrl || tab.url) {
    const url = tab.pendingUrl || tab.url;
    const isOAuth = OAUTH_DOMAINS.some(d => url.includes(d));
    if (isOAuth) {
      for (const [port, session] of sessions) {
        if (tab.openerTabId && session.tabIds.has(tab.openerTabId)) {
          await addTabToSession(port, tab.id);
          skiftAktiv(session, tab.id);
          // R173 (Opus, MAALT i modellen): skiftet til popuppen er udvidelsens eget. Lukker popuppen sig selv (et vellykket
          // login), gaar sessionen tilbage til aabneren - se onRemoved. Uden det stod agenten uden aktiv fane (no-active-tab).
          session.tilbageTil = { popup: tab.id, aabner: tab.openerTabId };
          persistSessions();
          break;
        }
      }
    }
  }
});

// 1.35 (#89): en lukket ny fane er ikke laengere et svar.
chrome.tabs.onRemoved.addListener((tabId) => { nyeFaner.delete(tabId); });

// ── Deep Shadow DOM Query ────────────────────────────────────────────────────
// querySelectorDeep: finds elements inside shadow DOMs (Shopify, Salesforce, etc.)

function buildDeepQueryJS(selector) {
  return `(function() {
    function queryDeep(root, sel) {
      const el = root.querySelector(sel);
      if (el) return el;
      for (const node of root.querySelectorAll('*')) {
        if (node.shadowRoot) {
          const found = queryDeep(node.shadowRoot, sel);
          if (found) return found;
        }
      }
      return null;
    }
    return queryDeep(document, ${JSON.stringify(selector)});
  })()`;
}

// ── Date Input Helpers ──────────────────────────────────────────────────────

const MONTHS_EN = ['january','february','march','april','may','june','july','august','september','october','november','december'];
const MONTHS_DA = ['januar','februar','marts','april','maj','juni','juli','august','september','oktober','november','december'];
const MONTHS_ABBR_EN = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];

function parsePlaceholderFormat(placeholder) {
  if (!placeholder) return null;
  const upper = placeholder.toUpperCase();
  let sep = null;
  if (upper.includes('/')) sep = '/';
  else if (upper.includes('-')) sep = '-';
  else if (upper.includes('.')) sep = '.';
  else return null;
  const parts = upper.split(sep);
  if (parts.length !== 3) return null;
  const order = parts.map(p => p.includes('Y') ? 'Y' : p.includes('M') ? 'M' : p.includes('D') ? 'D' : null);
  if (order.includes(null) || new Set(order).size !== 3) return null;
  const padded = parts.map(p => p.length >= 2);
  // Fjerde runde: YY og YYYY skal kunne skelnes, ellers skrives "2026" i et felt der kun tager to cifre.
  const lengths = parts.map(p => p.length);
  return { sep, order, padded, lengths };
}

function isoToFormat(iso, fmt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new Error('Invalid ISO date: ' + iso);
  const [, y, mo, d] = m;
  return fmt.order.map((slot, i) => {
    if (slot === 'Y') return fmt.lengths && fmt.lengths[i] === 2 ? y.slice(2) : y;
    if (slot === 'M') return fmt.padded[i] ? mo : String(parseInt(mo, 10));
    if (slot === 'D') return fmt.padded[i] ? d : String(parseInt(d, 10));
  }).join(fmt.sep);
}

function parseMonthYearText(text) {
  if (!text) return null;
  const cleaned = text.toLowerCase().trim();
  const tables = [MONTHS_EN, MONTHS_DA, MONTHS_ABBR_EN];
  for (const table of tables) {
    for (let i = 0; i < table.length; i++) {
      if (cleaned.includes(table[i])) {
        const ym = cleaned.match(/(\d{4})/);
        if (ym) return { year: parseInt(ym[1], 10), month: i + 1 };
      }
    }
  }
  const num = cleaned.match(/(\d{1,2})[\/\-\s.](\d{4})/);
  if (num) return { year: parseInt(num[2], 10), month: parseInt(num[1], 10) };
  return null;
}

function valueLooksLikeIso(raaVaerdi, iso, fmt) {
  if (!raaVaerdi || !iso) return false;
  const [y, m, d] = iso.split('-');
  const Y = Number(y), M = Number(m), D = Number(d);
  // Fjerde runde: en aflaesning der BEGYNDER med den oenskede ISO-dato (fx "2026-01-02T12:00:00") er den dato,
  // uanset hvilket format placeholderen lover - ellers blev en korrekt dato afvist og kalenderen proevet oveni.
  if (raaVaerdi.trim().startsWith(iso) && !/\d/.test(raaVaerdi.trim().charAt(iso.length))) return true;
  // MAALT 11/9 af Astra (R5): klokkeslaet og tidszone er ikke en del af datoen. F2: "02/01 20:26" gav timen 20
  // som aaret 2020 og ok:true. F3: "02/01/2026 12:00 GMT" blev afvist af bogstavkontrollen paa "GMT", og
  // kalenderen blev proevet oveni. Begge fjernes foer datoen laeses.
  const value = raaVaerdi
    .replace(/\b\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(\s*[ap]\.?m\.?)?(?![\d:])/gi, ' ')
    .replace(/\b(GMT|UTC|UT|CET|CEST|EET|EEST|WET|WEST|BST|EST|EDT|CST|CDT|MST|MDT|PST|PDT)\b([+-]\d{1,2}(:?\d{2})?)?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!value) return false;
  // Astra, anden runde: tre `value.includes(...)` hver for sig godkendte "20/12/2026" som 2026-01-02.
  // Tredje runde: tre `digits.includes(...)` koerte stadig FOER kontrollen af hele tal, saa
  // "2026-1-1 02:00" blev 2026-11-02. Nu sammenlignes cifre som én streng KUN naar vaerdien udelukkende
  // ER otte cifre - og med kendt format kun i formatets raekkefoelge ("01/12/2026" under DD/MM/YYYY er
  // 1. december, ikke 12. januar).
  const ordener = fmt?.order ? [fmt.order] : [['Y', 'M', 'D'], ['D', 'M', 'Y'], ['M', 'D', 'Y']];
  const del = { Y: y, M: m, D: d };
  if (/^\s*\d{8}\s*$/.test(value)) {
    const cifre = value.trim();
    return ordener.some((o) => o.map((slot) => del[slot]).join('') === cifre);
  }
  // Hele tal fra vaerdiens START - et klokkeslaet bagefter maa ikke levere dag eller maaned.
  const tok = value.match(/\d+/g) || [];
  const passer = (slot, s) => {
    if (s === undefined) return false;
    if (slot === 'Y') return (s.length === 4 && Number(s) === Y) || (s.length === 2 && Number(s) === Y % 100);
    return s.length <= 2 && Number(s) === (slot === 'M' ? M : D);
  };
  // Fjerde runde: rene tal kun naar vaerdien ingen bogstaver har - i "2 Jan 26 05:00" blev timen ellers et aarstal.
  if (!/\p{L}/u.test(value) && ordener.some((o) => o.every((slot, i) => passer(slot, tok[i])))) return true;
  // Maanedsnavn ("2 Jan 2026", "2. maj 2026", "Jan 2, 2026"): dagen skal staa lige foer eller lige efter navnet.
  const navne = [/jan/, /feb/, /mar/, /apr/, /ma[iyj]/, /jun/, /jul/, /aug/, /sep/, /o[ck]t/, /nov/, /de[cz]/];
  const navn = navne[M - 1];
  if (navn) {
    const lav = value.toLowerCase();
    const n = navn.source;
    const foer = new RegExp('^\\s*(\\d{1,2})\\.?\\s+' + n + '[a-zæøå]*\\.?,?\\s+(\\d{4})(?!\\d)').exec(lav);
    const efter = new RegExp('^\\s*' + n + '[a-zæøå]*\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})(?!\\d)').exec(lav);
    for (const r of [foer, efter]) if (r && Number(r[1]) === D && Number(r[2]) === Y) return true;
  }
  return false;
}

async function getDateInputInfo(tabId, selector) {
  const json = await debuggerEval(tabId, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return JSON.stringify({ found: false });
    return JSON.stringify({
      found: true,
      tag: el.tagName,
      inputType: (el.type || '').toLowerCase(),
      min: el.getAttribute('min') || '',
      max: el.getAttribute('max') || '',
      readOnly: !!el.readOnly,
      disabled: !!el.disabled,
      placeholder: el.placeholder || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      value: el.value !== undefined ? el.value : (el.textContent || ''),
    });
  })()`);
  return JSON.parse(json);
}

async function readBackValue(tabId, selector) {
  const json = await debuggerEval(tabId, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return JSON.stringify({ value: null });
    return JSON.stringify({ value: el.value !== undefined ? el.value : (el.textContent || '') });
  })()`);
  return JSON.parse(json).value;
}

async function setDateNative(tabId, selector, iso) {
  const r = await safeExecuteScript(tabId, (sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return { ok: false, error: 'not-found' };
    try {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      el.focus();
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, val); else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
      return { ok: true, value: el.value };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }, [selector, iso]);
  if (r.cspBlocked) {
    await debuggerEval(tabId, `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, ${JSON.stringify(iso)}); else el.value = ${JSON.stringify(iso)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
    })()`);
    return { ok: true, csp: true };
  }
  return r.result || { ok: false, error: 'no-result' };
}

// R127 (Astra, model): har fokus feltet? { status: 'ja' | 'nej' | 'ukendt', tag, id }. Kun hoveddokumentets
// document.activeElement sammenlignes med feltet (feltet findes med document.querySelector, saa et felt i en shadow root
// findes slet ikke); navnet paa det element, der har fokus, foelger aabne shadow roots. En fejl er 'ukendt', ikke 'nej'.
async function fokusPaaFelt(tabId, selector) {
  const f = await evalAttached(tabId, `(() => { /* bmcpFokusPaaMaal */
    const el = document.querySelector(${JSON.stringify(selector)});
    let a = document.activeElement;
    const paaMaal = !!el && a === el;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return { paaMaal, tag: a ? a.tagName : null, id: a && a.id ? a.id : null };
  })()`).catch(() => null);
  if (!f || typeof f.paaMaal !== 'boolean') return { status: 'ukendt' };
  return { status: f.paaMaal ? 'ja' : 'nej', tag: f.tag, id: f.id };
}

// Vaerdierne i alle felter i hoveddokumentet (input, textarea, contenteditable), saa et fejlsvar kan sige, hvad der naaede at
// blive aendret - og hvor. R130 (Astra, model): felterne parres paa IDENTITET, ikke paa plads: elementerne gemmes i siden (under
// en tilfaeldig noegle) og sammenlignes med sig selv bagefter. Bytter siden om paa raekkefoelgen, er det ingen aendring.
async function feltFoer(tabId) {
  const noegle = '__bmcpFelt' + Math.random().toString(36).slice(2, 10);
  const ok = await evalAttached(tabId, `(() => { /* bmcpFeltFoer */
    window[${JSON.stringify(noegle)}] = Array.from(document.querySelectorAll('input, textarea, [contenteditable]'))
      .map((e) => ({ e: e, v: 'value' in e ? String(e.value) : String(e.textContent || '') }));
    return true;
  })()`).catch(() => false);
  return ok === true ? noegle : null;
}
async function feltAendringer(tabId, selector, noegle) {
  if (!noegle) return null;
  const r = await evalAttached(tabId, `(() => { /* bmcpFeltDiff */
    const foer = window[${JSON.stringify(noegle)}];
    if (!Array.isArray(foer)) return null;
    const maal = document.querySelector(${JSON.stringify(selector)});
    const ud = [];
    for (const x of foer) {
      const nu = 'value' in x.e ? String(x.e.value) : String(x.e.textContent || '');
      if (nu !== x.v) ud.push({ tag: x.e.tagName, id: x.e.id || null, target: x.e === maal, value_before: x.v, value: nu });
    }
    return ud;
  })()`).catch(() => null);
  return Array.isArray(r) ? r : null;
}

async function setDateMaskedTyping(tabId, selector, iso, format) {
  const formatted = isoToFormat(iso, format);
  await debuggerFocus(tabId, selector);
  await debuggerAttach(tabId);
  let noegle = null;
  try {
    // R126 + R127 (Astra i model, Opus i Chrome): et datofelt, hvis fokushaandtering flytter fokus til et andet felt, fik det
    // andet felts tekst slettet og datoen skrevet dér. Fokus tjekkes nu foer HVER skrivende handling (marker alt, slet,
    // indsaet); er det flyttet eller ukendt, stoppes der straks, og svaret siger hvad der naaede at blive aendret og hvor.
    noegle = await feltFoer(tabId);
    const stop = async (trin) => {
      const f = await fokusPaaFelt(tabId, selector);
      if (f.status === 'ja') return null;
      const aendret = await feltAendringer(tabId, selector, noegle);
      return { ok: false, focusMoved: f.status === 'nej', focusUnknown: f.status === 'ukendt', step: trin,
        focused: f.status === 'nej' ? { tag: f.tag, id: f.id } : null, changed: aendret };
    };
    let s;
    if ((s = await stop('select-all'))) return s;
    await markerAltAttached(tabId);
    if ((s = await stop('delete'))) return s;
    await sletMarkeretAttached(tabId);
    if ((s = await stop('typing'))) return s;
    await cdpSend(tabId, 'Input.insertText', { text: formatted });
    // Tab flytter blot fokus videre. Har siden selv flyttet fokus efter datoen (et felt, der hopper videre), sendes den ikke.
    if ((await fokusPaaFelt(tabId, selector)).status === 'ja') {
      await tastParAttached(tabId, { key: 'Tab', code: 'Tab', ...tastkodeFelter(9) }, { key: 'Tab', code: 'Tab', ...tastkodeFelter(9) });
    }
  } finally {
    if (noegle) await evalAttached(tabId, `delete window[${JSON.stringify(noegle)}]`).catch(() => {});
    await debuggerDetach(tabId);
  }
  return { ok: true, formatted };
}

const PICKER_OPEN_SELECTORS = [
  '[role="dialog"] [role="grid"]',
  '[role="dialog"] [role="gridcell"]',
  '.react-datepicker',
  '.MuiPickersPopper-root',
  '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
  '[class*="DayPicker"]:not(input)',
  '[class*="Calendar"][class*="open" i]',
];

async function isPickerOpen(tabId) {
  return await debuggerEval(tabId, `(() => {
    const sels = ${JSON.stringify(PICKER_OPEN_SELECTORS)};
    for (const s of sels) {
      try { if (document.querySelector(s)) return true; } catch {}
    }
    return false;
  })()`);
}

async function setDatePicker(tabId, selector, iso) {
  const [yStr, mStr, dStr] = iso.split('-');
  const targetYear = parseInt(yStr, 10);
  const targetMonth = parseInt(mStr, 10);
  const targetDay = parseInt(dStr, 10);

  const inputEl = await resolveElement(tabId, selector);
  if (!inputEl) return { ok: false, error: 'input-not-found' };
  await debuggerClick(tabId, inputEl.x, inputEl.y);

  let opened = false;
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 100));
    if (await isPickerOpen(tabId)) { opened = true; break; }
  }

  if (!opened) {
    const triggerClicked = await safeExecuteScript(tabId, (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const candidates = [
        ...(el.parentElement?.querySelectorAll('button, [role="button"], [aria-haspopup]') || []),
        ...(el.parentElement?.parentElement?.querySelectorAll('button, [role="button"], [aria-haspopup]') || []),
      ];
      for (const c of candidates) {
        const label = (c.getAttribute('aria-label') || '').toLowerCase();
        if (label.includes('calendar') || label.includes('date') || label.includes('vælg dato') || label.includes('open') || label.includes('åbn')) {
          c.click();
          return true;
        }
      }
      for (const c of candidates) {
        if (c.querySelector('svg, [class*="calendar" i]')) {
          c.click();
          return true;
        }
      }
      return false;
    }, [selector]);
    if (triggerClicked.result) {
      for (let i = 0; i < 15; i++) {
        await new Promise(r => setTimeout(r, 100));
        if (await isPickerOpen(tabId)) { opened = true; break; }
      }
    }
  }

  // Naar filvaelgeren aldrig aabnede, er det ene af to: siden aabnede den slet ikke, eller
  // den aabnede som OS-dialog uden for siden. Det andet kan ingen browser-udvidelse naa - CDP
  // ser kun det der sker i fanen. Det er den ENE af vores 26 vaegge der aerligt ligger uden for
  // browseren, og derfor det ene sted en henvisning til et skrivebords-vaerktoej er sand.
  if (!opened) return { ok: false, error: 'picker-did-not-open',
    note: 'The date picker never opened in the page. Either the trigger does not open one, ' +
          'or it opened as an operating-system dialog outside the page - which no browser ' +
          'extension can reach, this one included. If you have desktop-level tools in this ' +
          'session (an OS automation MCP server such as computer-mcp), that dialog is theirs ' +
          'to drive. Otherwise ask the user to pick the date.' };

  const MAX_NAV = 36;
  let navAttempts = 0;
  let lastHeader = null;
  let stuck = 0;
  let navExitReason = 'reached-target';
  let lastReachedMonthYear = null;
  for (let i = 0; i < MAX_NAV; i++) {
    const headerJson = await debuggerEval(tabId, `(() => {
      const roots = [
        document.querySelector('[role="dialog"]'),
        document.querySelector('.react-datepicker'),
        document.querySelector('.MuiPickersPopper-root'),
        document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'),
      ].filter(Boolean);
      for (const root of roots) {
        const candidates = [
          root.querySelector('[role="heading"]'),
          root.querySelector('[aria-live]'),
          root.querySelector('.MuiPickersCalendarHeader-label'),
          root.querySelector('.react-datepicker__current-month'),
          root.querySelector('.ant-picker-header-view'),
        ].filter(Boolean);
        for (const el of candidates) {
          const t = (el.textContent || '').trim();
          if (t.length > 0 && t.length < 80) return JSON.stringify({ text: t });
        }
      }
      return JSON.stringify({});
    })()`);
    const header = JSON.parse(headerJson);
    const parsed = parseMonthYearText(header.text || '');
    if (!parsed) {
      navExitReason = header.text ? 'header-parse-failed' : 'no-header-found';
      break;
    }
    lastReachedMonthYear = `${parsed.year}-${String(parsed.month).padStart(2, '0')}`;

    if (header.text === lastHeader) {
      stuck++;
      if (stuck >= 3) { navExitReason = 'navigation-stuck'; break; }
    } else {
      stuck = 0;
      lastHeader = header.text;
    }

    const delta = (targetYear * 12 + targetMonth) - (parsed.year * 12 + parsed.month);
    if (delta === 0) break;
    if (i === MAX_NAV - 1) {
      navExitReason = 'max-nav-exceeded';
    }

    const dir = delta > 0 ? 'next' : 'prev';
    const navClicked = await safeExecuteScript(tabId, (direction) => {
      const roots = [
        document.querySelector('[role="dialog"]'),
        document.querySelector('.react-datepicker'),
        document.querySelector('.MuiPickersPopper-root'),
        document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'),
      ].filter(Boolean);
      const labels = direction === 'next'
        ? ['next month', 'next', 'forward', 'næste']
        : ['previous month', 'previous', 'prev', 'back', 'forrige'];
      const classFallbacks = direction === 'next'
        ? ['.react-datepicker__navigation--next', '.ant-picker-header-next-btn', '.ant-picker-header-super-next-btn']
        : ['.react-datepicker__navigation--previous', '.ant-picker-header-prev-btn', '.ant-picker-header-super-prev-btn'];
      for (const root of roots) {
        const buttons = [...root.querySelectorAll('button, [role="button"]')];
        for (const b of buttons) {
          const label = (b.getAttribute('aria-label') || b.title || '').toLowerCase();
          if (labels.some(l => label.includes(l))) { b.click(); return true; }
        }
        for (const cs of classFallbacks) {
          const b = root.querySelector(cs);
          if (b) { b.click(); return true; }
        }
      }
      return false;
    }, [dir]);

    if (!navClicked.result) {
      await debuggerAttach(tabId);
      try {
        const key = delta > 0 ? 'PageDown' : 'PageUp';
        await tastParAttached(tabId, { key, code: key, ...tastkodeFelter(fysiskTast(key).vk) }, { key, code: key, ...tastkodeFelter(fysiskTast(key).vk) });
      } finally {
        await debuggerDetach(tabId);
      }
    }
    navAttempts++;
    await new Promise(r => setTimeout(r, 90));
  }

  const dayResult = await safeExecuteScript(tabId, (day, year, month, monthsEn, monthsDa, monthsAbbr) => {
    const roots = [
      document.querySelector('[role="dialog"]'),
      document.querySelector('.react-datepicker'),
      document.querySelector('.MuiPickersPopper-root'),
      document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)'),
    ].filter(Boolean);
    const monthEn = monthsEn[month - 1];
    const monthDa = monthsDa[month - 1];
    const monthAbbr = monthsAbbr[month - 1];

    for (const root of roots) {
      const cells = [...root.querySelectorAll('[role="gridcell"], .react-datepicker__day, .ant-picker-cell, [class*="PickersDay"]')];
      const isDisabled = (c) => c.getAttribute('aria-disabled') === 'true' ||
        c.classList.contains('disabled') ||
        c.classList.contains('react-datepicker__day--disabled') ||
        c.classList.contains('ant-picker-cell-disabled') ||
        c.classList.contains('Mui-disabled');
      const isOutside = (c) => {
        const cls = c.className || '';
        if (/outside|other-month|--prev|--next|adjacent/i.test(cls)) return true;
        if (c.classList.contains('react-datepicker__day--outside-month')) return true;
        if (c.classList.contains('ant-picker-cell') && !c.classList.contains('ant-picker-cell-in-view')) return true;
        return false;
      };

      for (const c of cells) {
        if (isDisabled(c) || isOutside(c)) continue;
        const label = (c.getAttribute('aria-label') || '').toLowerCase();
        if (!label) continue;
        const matchesMonth = label.includes(monthEn) || label.includes(monthDa) || label.includes(monthAbbr);
        const matchesYear = label.includes(String(year));
        const dayPattern = new RegExp('\\b' + day + '(st|nd|rd|th)?\\b');
        const dayPaddedPattern = new RegExp('\\b' + String(day).padStart(2, '0') + '\\b');
        if (matchesMonth && matchesYear && (dayPattern.test(label) || dayPaddedPattern.test(label))) {
          c.click();
          return { ok: true, method: 'aria-label', label };
        }
      }

      for (const c of cells) {
        if (isDisabled(c) || isOutside(c)) continue;
        const text = (c.textContent || '').trim();
        if (text === String(day) || text === String(day).padStart(2, '0')) {
          c.click();
          return { ok: true, method: 'text-content' };
        }
      }
    }
    return { ok: false, error: 'day-not-found' };
  }, [targetDay, targetYear, targetMonth, MONTHS_EN, MONTHS_DA, MONTHS_ABBR_EN]);

  if (!dayResult.result || !dayResult.result.ok) {
    return {
      ok: false,
      error: dayResult.result?.error || 'day-click-failed',
      navAttempts,
      navExitReason,
      lastReachedMonthYear,
      targetMonthYear: `${targetYear}-${String(targetMonth).padStart(2, '0')}`,
    };
  }

  await new Promise(r => setTimeout(r, 350));
  return { ok: true, method: dayResult.result.method, navAttempts };
}

async function collectVisibleErrors(tabId, selector) {
  const json = await debuggerEval(tabId, `(() => {
    const errs = [];
    const el = document.querySelector(${JSON.stringify(selector)});
    if (el?.getAttribute('aria-invalid') === 'true') errs.push('aria-invalid=true on input');
    const candidates = [
      ...document.querySelectorAll('[role="alert"], .error-text, [class*="error" i]:not(input):not(button)'),
    ].slice(0, 8);
    for (const c of candidates) {
      const t = (c.textContent || '').trim();
      if (t && t.length < 200 && c.offsetHeight > 0) errs.push(t);
    }
    return JSON.stringify(errs);
  })()`);
  try { return JSON.parse(json); } catch { return []; }
}

// ── Overlay Dismissal Helper ────────────────────────────────────────────────

async function dismissOverlays(tabId, scope = 'non_critical', maxPasses = 3) {
  // Clamp to sensible range; reject sloppy input
  const passes = Math.max(1, Math.min(10, Number.isInteger(maxPasses) ? maxPasses : 3));
  const allDismissed = [];
  const allSkipped = [];

  for (let pass = 0; pass < passes; pass++) {
    const r = await safeExecuteScript(tabId, (s) => {
      const dismissed = [];
      const skipped = [];

      // "Safe" texts cannot revert form data — they're purely informational close affordances
      const safeTexts = [
        "luk", "dismiss", "close", "got it", "got it, thanks",
        "not now", "ikke nu", "senere", "later",
        "don't show", "don't show again", "dont show again", "dont show",
        "no thanks", "maybe later", "ok", "ok!", "okay",
      ];
      // "Ambiguous" texts MAY revert partial form data ("Cancel" usually reverts state)
      // — only used when overlay has no editable form fields, or in aggressive scope
      // ── VETO-LISTE (MAALT 23/8 — det dyreste fund i hele auditten) ────────────
      //
      // Koert med den ORDRETTE kode mod knapper i en rigtig browser trykkede
      // dismiss_overlays paa "Close account", "Close and delete everything",
      // "Cancel subscription" og "Afvis betalingen permanent" — og paa enhver knap
      // med aria-label="Close account" eller "Luk kontoen". Det skete i DEFAULT-scope,
      // ikke kun aggressive.
      //
      // Aarsagen: "close" og "luk" er lovlige luk-ord, og matchningen havde ingen
      // ord-graense. "Close account" indeholder "close". Og instruktionerne beder
      // agenten kalde dismiss_overlays FOER hvert stoerre skridt, saa det ville ske
      // paa hver eneste side hvor saadan en knap findes.
      //
      // Et luk-ord er derfor ikke laengere nok: findes ET af disse ord i teksten eller
      // aria-labelen, klikkes der ALDRIG — uanset hvor godt resten matcher. Det er en
      // veto, ikke en vaegtning. Et overlay der ikke bliver lukket koster et ekstra
      // skridt; en lukket konto koster brugeren penge eller adgang.
      const VETO = [
        'account', 'konto', 'subscription', 'abonnement', 'membership', 'medlemskab',
        'payment', 'betaling', 'kort', 'card', 'billing', 'faktura', 'invoice',
        'delete', 'slet', 'remove', 'fjern', 'erase', 'wipe', 'destroy',
        'permanent', 'permanently', 'forever', 'for evigt', 'irreversibl',
        'unsubscribe', 'opsig', 'afmeld', 'terminate', 'opheav',
        'deactivate', 'deaktiver', 'disable', 'deaktivér',
        'sign out', 'log out', 'log ud', 'logout', 'sign-out',
        'order', 'ordre', 'purchase', 'koeb', 'køb', 'refund', 'refunder',
      ];
      const erFarlig = (tekst) => {
        const t = (tekst || '').toLowerCase();
        return VETO.some((v) => t.includes(v));
      };

      const ambiguousTexts = [
        "skip", "cancel", "afvis", "spring over",
      ];
      const xChars = ['×', '✕', '✖', '⨯'];

      // MAALT 21/8: her stod `if (!el || !el.offsetParent && el.tagName !== 'BODY') return false`.
      // offsetParent er ALTID null for et position:fixed-element — det er ikke en fejl i
      // browseren, det er definitionen. Saa hele overlay-fjerneren var blind for praecis
      // den slags elementer som cookie-bannere, samtykke-bjaelker og modaler ER. Et
      // synligt fixed-banner med <button aria-label="Close"> blev hverken fundet som
      // overlay eller som luk-knap: dismissed:[], skipped:[], count:0 — tavst intet.
      //
      // Rigtig synlighed laeses af layout og stil, ikke af offsetParent.
      const isVisible = (el) => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return false;
        if (parseFloat(st.opacity) === 0) return false;
        return true;
      };

      const findCloseAffordance = (overlay, allowAmbiguous) => {
        const all = [...overlay.querySelectorAll('button, [role="button"], a[href="#"], [aria-label]')];
        const allTexts = allowAmbiguous ? [...safeTexts, ...ambiguousTexts] : safeTexts;

        // Priority 1: aria-label match. MAALT 23/8: "always safe" var FORKERT — aria-label
          // "Close account" indeholder "close", saa knappen blev trykket. Vetoet nedenfor
          // er derfor det foerste der koeres, foer nogen match overhovedet forsoeges.
        for (const c of all) {
          if (!isVisible(c)) continue;
          const label = (c.getAttribute('aria-label') || '').toLowerCase();
          if (!label) continue;
            if (erFarlig(label) || erFarlig(c.textContent)) continue;   // veto — se listen ovenfor
          if (label.includes('close') || label.includes('dismiss') || label.includes('luk')) {
            return { el: c, method: 'aria-label', label };
          }
          if (allowAmbiguous && label.includes('afvis')) {
            return { el: c, method: 'aria-label', label };
          }
        }

        // Priority 2: button text exact match
        for (const c of all) {
          if (!isVisible(c)) continue;
          const text = (c.textContent || '').trim().toLowerCase();
          if (!text || text.length > 30) continue;
          if (erFarlig(text) || erFarlig(c.getAttribute('aria-label'))) continue;   // veto
          if (allTexts.some(t => text === t || text === t + '!' || text === t + '.')) {
            return { el: c, method: 'text-exact', label: text };
          }
        }
        // Priority 3: button text contains
        for (const c of all) {
          if (!isVisible(c)) continue;
          const text = (c.textContent || '').trim().toLowerCase();
          if (!text || text.length > 40) continue;
          // MAALT 22/8: contains-passet gjorde "ok" til en delstreng-traeffer, saa
          // "Book a demo", "Unlock account" og "Cookie settings" blev klikbare — i
          // DEFAULT-scope. Korte ord maa kun matche eksakt (prioritet 2 ovenfor).
          if (erFarlig(text) || erFarlig(c.getAttribute('aria-label'))) continue;   // veto
          if (allTexts.filter(t => t.length >= 5).some(t => text.includes(t))) {
            return { el: c, method: 'text-contains', label: text };
          }
        }

        // Priority 4: × character buttons (always safe — these are universal close)
        for (const c of all) {
          if (!isVisible(c)) continue;
          const text = (c.textContent || '').trim();
          if (erFarlig(c.getAttribute('aria-label'))) continue;   // et × med farlig aria-label
          if (xChars.includes(text)) {
            return { el: c, method: 'x-char', label: text };
          }
        }

        return null;
      };

      const overlays = new Set();
      const selectors = [
        '[role="dialog"]:not([aria-hidden="true"])',
        '[role="alertdialog"]:not([aria-hidden="true"])',
        '[role="tooltip"]:not([aria-hidden="true"])',
        '[role="alert"]',
        '[class*="modal" i]:not([class*="-hidden"]):not([style*="display: none"])',
        '[class*="tooltip" i]:not([class*="-hidden"])',
        '[class*="popover" i]:not([class*="-hidden"])',
        '[class*="overlay" i]:not([class*="-hidden"])',
        '[class*="banner" i]:not([class*="-hidden"]):not(input):not(button)',
        '[data-testid*="dialog" i]',
        '[data-testid*="modal" i]',
        // MAALT 22/8 af flowtesten: listen matchede kun paa class, aldrig paa id. Et
        // helt almindeligt <div id="banner"> blev derfor ALDRIG set som et overlay —
        // og cookie-bannere skrives lige saa ofte med id som med class. Hullet var
        // skjult indtil i dag, fordi det strukturelle fixed/sticky-spor fangede dem
        // alligevel; det spor blev skaaret efter sikkerhedsreview, og saa stod hullet
        // bart. De samme fem ord, samme regler — bare paa id.
        //
        // Det her er IKKE det skaarne spor i ny form: her har sideforfatteren selv
        // kaldt elementet en dialog/modal/banner. Det er en eksplicit erklaering, ikke
        // et gaet ud fra placering, saa faren ved delstrengs-matchning gaelder ikke.
        '[id*="modal" i]:not(input):not(button)',
        '[id*="overlay" i]:not(input):not(button)',
        '[id*="popover" i]:not(input):not(button)',
        '[id*="banner" i]:not(input):not(button)',
        '[id*="dialog" i]:not(input):not(button)',
      ];
      for (const sel of selectors) {
        try {
          for (const el of document.querySelectorAll(sel)) {
            if (isVisible(el) && el.tagName !== 'INPUT' && el.tagName !== 'BUTTON') {
              overlays.add(el);
            }
          }
        } catch {}
      }

      // Et strukturelt spor (alt fixed/sticky over 40x20px som overlay-kandidat) blev
      // proevet 21/8 og SKAARET 22/8 efter sikkerhedsreview: findCloseAffordance matcher
      // paa delstrenge, saa "Cancel subscription", "Close account" og "Book now" (via "ok")
      // alle blev klikkbare — paa hver eneste side, og instruktionerne beder agenten kalde
      // dismiss_overlays foer hvert stoerre skridt. Den maalte fejl var offsetParent-
      // blindheden i isVisible ovenfor; den er rettet. Sporet var ny adfaerd uden bevist
      // behov. Genindfoeres kun med eksakt tekstmatch og et krav om luk-affordance som
      // direkte barn.

      for (const overlay of overlays) {
        const role = overlay.getAttribute('role') || (overlay.className || '').split(' ')[0] || 'unknown';

        // Inspect for editable form fields
        const editableTextInputs = overlay.querySelectorAll(
          'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled]), [contenteditable]:not([contenteditable="false"])'
        );
        const allEditableInputs = overlay.querySelectorAll(
          'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled]), [contenteditable]:not([contenteditable="false"])'
        );
        const hasTextFields = editableTextInputs.length > 0;
        // An editor may keep its text in a frame of its own (TinyMCE, CKEditor).
        const tekstIRamme = [...overlay.querySelectorAll('iframe')].some((r) => {
          try { const d = r.contentDocument; return (d.body.isContentEditable || d.designMode === 'on') && d.body.textContent.trim() !== ''; } catch { return false; }
        });
        const hasOnlyCheckboxRadios = !hasTextFields && allEditableInputs.length > 0;
        // Closing throws away what is typed, so a dialog with text in a field stays (not in aggressive).
        const typed = s !== 'aggressive' && (tekstIRamme || [...editableTextInputs].some((f) => isVisible(f) &&
          (f.tagName === 'TEXTAREA' || (f.tagName === 'INPUT' && /^(text|search|email|url|tel|password|number)$/.test(f.type))
            ? String(f.value || '').trim() !== ''
            : f.tagName !== 'INPUT' && String(f.textContent || '').trim() !== '')));
        if (typed) {
          skipped.push({ role, reason: 'text-typed-in-a-field', hasTextFields: true, hasOnlyCheckboxRadios });
          continue;
        }

        // Determine if ambiguous keywords (Skip/Cancel/Afvis) are allowed
        let allowAmbiguous;
        if (s === 'aggressive') {
          allowAmbiguous = true;
        } else if (role === 'tooltip' || role === 'alert') {
          allowAmbiguous = true;  // tooltips never hold form data
        } else if (hasTextFields) {
          allowAmbiguous = false; // protect form data — only safe keywords
        } else {
          allowAmbiguous = true;  // checkbox-only or empty dialogs — fair game
        }

        const found = findCloseAffordance(overlay, allowAmbiguous);
        if (found) {
          try {
            found.el.click();
            dismissed.push({ role, method: found.method, label: found.label, scope: allowAmbiguous ? 'ambiguous-ok' : 'safe-only' });
          } catch (e) {
            skipped.push({ role, reason: 'click-error', error: e.message });
          }
        } else {
          skipped.push({
            role,
            reason: hasTextFields && !allowAmbiguous
              ? 'no-safe-dismiss-affordance (text fields present)'
              : 'no-dismiss-affordance-found',
            hasTextFields,
            hasOnlyCheckboxRadios,
          });
        }
      }

      return { dismissed, skipped };
    }, [scope]);

    const passResult = r.result || { dismissed: [], skipped: [] };
    if (pass === 0) allSkipped.push(...passResult.skipped);
    if (passResult.dismissed.length === 0) break;
    allDismissed.push(...passResult.dismissed);
    await new Promise(r2 => setTimeout(r2, 250));
  }

  return { dismissed: allDismissed, skipped: allSkipped };
}

// ── Combobox / Autocomplete Helper ──────────────────────────────────────────

// set_combobox's look at the page. 'find': the best enabled option, marked, and how often its text already stands as a chip.
// 'check': what the field and the chips hold. 'synth': the mouse events on the marked option. 'unmark'. Self-contained.
function comboSide(mode, selector, val, valgt) {
  const maerket = () => document.querySelector('[data-bmcp-opt]');
  const fjern = () => { const m = maerket(); if (m) m.removeAttribute('data-bmcp-opt'); };
  if (mode === 'unmark') { fjern(); return true; }
  if (mode === 'synth') {
    const o = maerket();
    if (!o) return false;
    const P = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      o.dispatchEvent(new (t.startsWith('pointer') ? P : MouseEvent)(t, { bubbles: true, cancelable: true, button: 0 }));
    }
    o.click();
    return true;
  }
  const felt = document.querySelector(selector);
  const tekst = (o) => (o.textContent || '').trim();
  const valg = () => {
    const alle = [];
    for (const lb of [...document.querySelectorAll('[role="listbox"], [role="grid"][aria-label*="suggest" i], [class*="autocomplete" i], [class*="menu" i][role]:not([aria-hidden="true"])')]
      .filter(lb => lb.offsetHeight > 0)) {
      const opts = [...lb.querySelectorAll('[role="option"], [role="menuitem"], [data-option-index]')];
      if (opts.length === 0) opts.push(...lb.querySelectorAll('li, [class*="option" i]:not([class*="optgroup" i])'));
      alle.push(...opts.filter(o => o.getAttribute('aria-disabled') !== 'true' && !o.classList.contains('disabled') && o.offsetHeight > 0));
    }
    return alle;
  };
  const chips = (t) => {
    let rod = felt;
    for (let i = 0; i < 3 && rod && rod.parentElement && rod.parentElement !== document.body; i++) rod = rod.parentElement;
    if (!rod) return 0;
    return [...rod.querySelectorAll('*')].filter(n => n !== felt && (n.textContent || '').replace(/[×✕✖]/g, '').trim() === t &&
      !(n.closest && n.closest('[role="listbox"], [role="option"], [data-option-index], [data-bmcp-opt]'))).length;
  };
  if (mode === 'check') {
    const o = maerket();
    return { value: felt && 'value' in felt ? String(felt.value) : null, open: valg().some(x => tekst(x) === valgt),
      marked: !!(o && o.getAttribute('aria-selected') === 'true' && o.closest('[aria-multiselectable="true"]')), chips: chips(valgt) };
  }
  fjern();
  const alle = valg();
  const q = String(val).toLowerCase();
  let method = null, o = null;
  for (const [navn, passer] of [['exact', (t) => t === q], ['startsWith', (t) => t.startsWith(q)], ['contains', (t) => t.includes(q)]]) {
    o = alle.find(x => passer(tekst(x).toLowerCase()));
    if (o) { method = navn; break; }
  }
  if (o) o.setAttribute('data-bmcp-opt', '1');
  return { count: alle.length, sig: alle.map(tekst).join('\n'), method, text: o ? tekst(o) : null, chips: o ? chips(tekst(o)) : 0 };
}

async function setCombobox(tabId, selector, values, opts = {}) {
  const valueList = Array.isArray(values) ? values : [values];
  const multi = !!opts.multi;
  const queryPrefixLen = opts.query_chars || 4;
  const waitMs = opts.wait_ms || 3000;
  const waitIterations = Math.max(1, Math.ceil(waitMs / 100));
  const results = [];

  // MAALT 9/9-2026: paa en aegte <select> brugte den her 8,5 sekunder paa at sige nej.
  // Den klikkede feltet, forsoegte at tomme det med en input-vaerdisaetter (en <select>
  // ER ikke et input), skrev tekst ind, og pollede saa 30 gange efter en listbox der
  // aldrig kan opstaa — for saa at svare "no-options-rendered". Kapaciteten fandtes hele
  // tiden i browser_select_option, som klarer samme felt paa 9 ms. Nu siger den det
  // med det samme i stedet for at lade agenten vente og gaette.
  const erNativeSelect = await debuggerEval(tabId, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    return el?.tagName === 'SELECT';
  })()`).catch(() => false);
  if (erNativeSelect) {
    return {
      ok: false,
      error: 'native-select',
      hint: 'The field is a plain <select>. Use browser_select_option instead - ' +
            'set_combobox is for dropdowns built from div/li with a listbox.',
      selector,
    };
  }

  let omridsPauseTaget = false;   // #106 (S2): pausen tages kun ved den foerste vaerdi
  for (const val of valueList) {
    // Review 30/11: «Stop all agents» midt i en raekke vaerdier - resten vaelges ikke.
    if (pausetNu) { results.push({ value: val, ok: false, error: 'paused-by-user', sent: false }); continue; }
    try {
      const inputEl = await resolveElement(tabId, selector);
      if (!inputEl) {
        results.push({ value: val, ok: false, error: 'input-not-found' });
        continue;
      }
      // FUNDET 13/9 af BAADE Astra og Fable, uafhaengigt: her stod `await debuggerClick(...)`
      // og svaret blev kastet vaek. `klikLandede()` er den faelles regel som click, click_xy
      // og select_option allerede bruger - set_combobox var det ene sted der ikke spurgte.
      // Landede klikket ikke, gik soegeteksten i det felt der HAVDE fokus, og vi ventede
      // wait_ms for saa at sige 'no-options-rendered'. En bivirkning i et fremmed felt,
      // meldt som sidens skyld. Et UVIST klik stopper os ikke - kun et maalt nej.
      // #106 (S2): omridset og dets pause lader op til 1,25 s gaa mellem maalingen og klikket - og dette klik har ingen maalvagt. Et
      // banner, der skubber siden ned, eller en navigation lader saa klikket (og soegeteksten) lande i et andet felt. Derfor maales
      // feltet igen, naar omridset tog tid: har midtpunktet flyttet sig mere end 1 px, eller er feltet vaek, klikkes der ikke.
      // Kun den foerste vaerdi tager pausen; de naeste tegner omridset igen uden.
      const tog = opts.omrids ? await opts.omrids(inputEl, omridsPauseTaget) : false;
      if (opts.omrids) omridsPauseTaget = true;
      if (tog) {
        const igen = await findElement(tabId, selector, true).catch(() => null);
        if (!igen || igen.found !== true || Math.abs(igen.x - inputEl.x) > 1 || Math.abs(igen.y - inputEl.y) > 1) {
          results.push({ value: val, ok: false, error: 'field-moved-before-click', sent: false,
            note: 'The field moved or disappeared while the highlight was shown (a banner, a navigation, a page that re-rendered), ' +
                  'so nothing was clicked and no text was typed. Call browser_set_combobox again.' });
          continue;
        }
      }
      const aabneKlik = await debuggerClick(tabId, inputEl.x, inputEl.y);
      if (aabneKlik && aabneKlik.landed === false && !klikLandede(aabneKlik)) {
        results.push({ value: val, ok: false, error: 'click-did-not-open-list',
          note: 'The click meant to open the dropdown never reached the page, so the list cannot ' +
                'appear. Something may be covering the field (cookie banner, overlay), or the tab ' +
                'is in the background, where Chrome does not deliver mouse input. Call browser_dismiss_overlays ' +
                'or browser_switch_tab and try again.' });
        continue;
      }
      await new Promise(r => setTimeout(r, 120));

      // Clear input only if non-empty. Backspace on empty multi-select deletes the previous chip
      // (react-select, MUI Autocomplete, Meta combobox all behave this way) — so we use native
      // value-setter to clear cleanly without ever pressing Backspace on an empty field.
      const currentValue = await readBackValue(tabId, selector);
      if (currentValue) {
        await safeExecuteScript(tabId, (sel) => {
          const el = document.querySelector(sel);
          if (!el) return;
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ''); else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }, [selector]);
      }

      // Type partial query via Input.insertText (bypasses per-keystroke validators)
      const query = val.slice(0, Math.min(queryPrefixLen, val.length));
      await debuggerAttach(tabId);
      await cdpSend(tabId, 'Input.insertText', { text: query });

      // FUNDET 13/9 af Astra: naar listen ikke kom, svarede vi 'no-options-rendered' - som
      // peger paa siden. Men vejen hertil gaar gennem to CDP-kommandoer der KVITTERER uden
      // at love levering (klikket der aabner feltet, og selve skrivningen). Landede de ikke,
      // er det ikke siden der mangler muligheder.
      //
      // Vi kan ikke maale klikket uden at bygge et bevis til. Feltet KAN vi laese. Og kun paa
      // et rigtigt inputfelt: peger vaelgeren paa en indpakning, er en tom textContent intet
      // bevis, saa den sag forbliver unknown og gaar den lange vej som foer.
      const efterSkrift = await debuggerEval(tabId, `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el || !('value' in el)) return null;
        return el.value;
      })()`).catch(() => null);
      if (efterSkrift === '') {
        results.push({ value: val, ok: false, error: 'search-text-not-delivered', query,
          note: 'The field was empty after the search text was sent, so it never arrived. ' +
                'The page is not missing options - it was never asked. The tab may be in the ' +
                'background, where Chrome does not deliver mouse or keyboard input. Call browser_switch_tab ' +
                'and try again.' });
        continue;
      }

      // Wait until the list answers the typed text: the best match, unchanged since the last look (one look more for a
      // partial match). A list that is still the old one is not yet a "no match".
      const paaSiden = (mode, valgt) => debuggerEval(tabId,
        `(${comboSide.toString()})(${JSON.stringify(mode)}, ${JSON.stringify(selector)}, ${JSON.stringify(val)}, ${JSON.stringify(valgt || null)})`)
        .catch(() => null);
      let fundet = null, forrige = null, ens = 0, antal = 0;
      for (let i = 0; i < waitIterations; i++) {
        await new Promise(r => setTimeout(r, 100));
        const f = await paaSiden('find');
        fundet = f || null;
        if (f && f.count) antal = f.count;
        ens = f && f.sig === forrige ? ens + 1 : 0;
        forrige = f ? f.sig : null;
        if (f && f.method && ens >= (f.method === 'exact' ? 1 : 2)) break;
      }

      // The search text stays in the field when nothing is chosen: say so.
      const iFeltet = async () => {
        const s = await paaSiden('check');
        return s && typeof s.value === 'string' && s.value ? { field_text: s.value } : {};
      };
      if (!fundet || !fundet.method) {
        results.push(antal ? { value: val, ok: false, error: 'no-match-found', optionCount: antal, ...await iFeltet() }
          : { value: val, ok: false, error: 'no-options-rendered', query, waitMs });
        continue;
      }

      // A real mouse click in a visible tab (many lists choose on mousedown); where Chrome delivers no mouse input, or
      // nothing could be sent, the same events from inside the page. Never both.
      let sendt = false;
      if (await debuggerEval(tabId, 'document.visibilityState === "visible"').catch(() => false) === true) {
        const mal = await resolveElement(tabId, '[data-bmcp-opt]').catch(() => null);
        if (mal && mal.found !== false && !mal.covered) {
          try {
            const k = await debuggerClick(tabId, mal.x, mal.y, true);
            sendt = !(k && (k.vaek || k.ikkeArmeret || (k.blokeret && k.foerSendt)));
          } catch (e) { sendt = true; }
        }
      }
      if (!sendt) await paaSiden('synth');

      // Read back what is chosen: the field, a new chip, or aria-selected in a multi-select list.
      const chosen = fundet.text;
      const lav = (t) => String(t ?? '').trim().toLowerCase();
      let nu = null, bevist = false;
      for (let i = 0; i < 5 && !bevist; i++) {
        await new Promise(r => setTimeout(r, 100));
        nu = await paaSiden('check', chosen);
        if (!nu) continue;
        const v = lav(nu.value), c = lav(chosen);
        const passer = !!v && (v === c || (v.length >= 3 && (c.includes(v) || v.includes(c))));
        bevist = nu.marked || nu.chips > fundet.chips || (passer && v !== lav(query)) || (v === c && !!v && !nu.open);
      }
      await paaSiden('unmark');

      if (bevist) {
        results.push({ value: val, ok: true, method: fundet.method, selected: chosen });
        if (multi) {
          await new Promise(r => setTimeout(r, 250));
        }
      } else if (nu && typeof nu.value === 'string' && lav(nu.value) === lav(query)) {
        results.push({ value: val, ok: false, error: 'not-selected', clicked: chosen, field_text: nu.value,
          note: 'The option was clicked, but the field still holds only the search text. Take a browser_snapshot and pick the ' +
                'option with browser_click, or with browser_press_key ArrowDown and Enter.' });
      } else {
        results.push({ value: val, ok: true, method: fundet.method, selected: chosen, verified: false,
          note: 'The option was clicked, but neither the field nor a chip shows it, so the selection is not proven. ' +
                'Check the page before moving on.' });
      }
    } catch (e) {
      results.push({ value: val, ok: false, error: e?.message || String(e) });
    }
  }

  const uvis = results.find((r) => r.verified === false);
  return { ok: results.every(r => r.ok), ...(uvis ? { unverified: true, note: uvis.note } : {}), results };
}

// ── File Drop Helper (for drop-zones without <input type="file">) ───────────

// #131 (arasmileska, 27/11-2026, 2 af 2 koersler): drop_file og upload_file lagde vaelgeren direkte i document.querySelector.
// En tekstvaelger («text=Add photo», «button:text(Add photo)») kastede en SyntaxError i siden, og agenten fik kun «Error:
// Uncaught». Nu findes et tekstmaal med samme finder som browser_click (klikMaal) og maerkes midlertidigt, saa resten af vejen
// bruger en CSS-vaelger; en ugyldig CSS-vaelger svarer invalid-selector som de andre vaerktoejer.
// Svar: { css, merke } at bruge, eller { svar } at give agenten (intet er sendt til siden).
async function filVaelger(tabId, selector, ikkeFundetFejl) {
  const p = parseSelector(selector);
  if (p.type === 'text') {
    const merke = '__bmcp_fil_sel_' + Math.random().toString(36).slice(2, 10);
    const fundet = await debuggerEval(tabId, `(() => { const el = (${klikMaal})(null, ${JSON.stringify(p.text)}, ${JSON.stringify(p.tag)}, false, true, true);
      if (!el || typeof el.setAttribute !== 'function') return false; el.setAttribute('data-bmcp-fil-sel', ${JSON.stringify(merke)}); return true; })()`);
    if (fundet !== true) return { svar: { ok: false, error: ikkeFundetFejl, detail: selector } };
    return { css: `[data-bmcp-fil-sel="${merke}"]`, merke };
  }
  const fejl = await ugyldigSelector(tabId, selector);
  if (fejl) return { svar: ugyldigSvar(selector, fejl) };
  return { css: selector, merke: null };
}
async function fjernFilMaerke(tabId, v) {
  if (!v || !v.merke) return;
  await debuggerEval(tabId, `(() => { const el = document.querySelector(${JSON.stringify(v.css)}); if (el) el.removeAttribute('data-bmcp-fil-sel'); })()`).catch(() => {});
}

// Runs in the page with a detached file input as `this`. A browser only fires drop where dragover was cancelled, so we do the same.
function slipFilerISiden(sel) {
  const el = document.querySelector(sel);
  if (!el || !this.files.length) return false;
  const dt = new DataTransfer();
  for (const f of this.files) dt.items.add(f);
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  const send = (type) => { const e = new DragEvent(type, o); el.dispatchEvent(e); return e.defaultPrevented; };
  send('dragenter');
  if (!send('dragover')) { send('dragleave'); return false; }
  send('drop');
  return true;
}

// null = nothing on the target took the drag (or it could not be tried): the caller answers no-file-input-found.
async function slipFiler(tabId, selector, fileList) {
  try {
    const felt = await cdpSend(tabId, 'Runtime.evaluate', { returnByValue: false,
      expression: `Object.assign(document.createElement('input'), { type: 'file', multiple: true })` });
    const objectId = felt?.result?.objectId;
    if (!objectId) return null;
    await cdpSend(tabId, 'DOM.setFileInputFiles', { objectId, files: fileList });
    const r = await cdpSend(tabId, 'Runtime.callFunctionOn', { objectId, returnByValue: true,
      functionDeclaration: slipFilerISiden.toString(), arguments: [{ value: selector }] });
    if (r?.result?.value !== true) return null;
    return { ok: true, method: 'synthetic-drop', files: fileList, unverified: true,
      note: 'No file input and no file chooser, so a drag and drop was simulated on the target and something on the page took it (this can also be a ' +
        'page-wide guard against stray drops). Check that the file shows up before going on; if it did not, ask the user to drag it in.' };
  } catch (e) {
    const filAdgang = await filAdgangsSvar(e?.message || String(e));
    return filAdgang ? { ok: false, method: 'synthetic-drop', ...filAdgang, ...await faneFelter(tabId) } : null;
  }
}

// select_option: a text= selector is not CSS. If it points at a visible native <select> (its label or one of its options),
// that one is marked; otherwise css is null and the custom-dropdown path looks the text up itself. A width is not enough: a
// visibility:hidden twin (or one in a closed <details>) keeps its box, and it took the choice from the field on screen with ok:true
// (seen twice in real Chrome, 25/12). opacity 0 still counts: a page puts the real <select> there, over a box it draws itself.
async function selectVaelger(tabId, selector) {
  const p = parseSelector(selector);
  if (p.type !== 'text') return { css: selector, merke: null };
  const merke = '__bmcp_valg_sel_' + Math.random().toString(36).slice(2, 10);
  const fundet = await debuggerEval(tabId, `(() => { const lav = (t) => String(t || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const t = lav(${JSON.stringify(p.text)}), tag = ${JSON.stringify(p.tag)};
    const navn = (x) => [x.getAttribute('aria-label'), ...[...(x.labels || [])].map((l) => [...l.childNodes].filter((n) => !n.contains(x)).map((n) => n.textContent).join(' '))]
      .some((n) => lav(n).replace(/[\\s:*]+$/, '') === t.replace(/[\\s:*]+$/, ''));
    const ses = (x) => { const cs = getComputedStyle(x); return x.getBoundingClientRect().width > 0 && cs.visibility !== 'hidden' && cs.visibility !== 'collapse' &&
      !(x.checkVisibility && !x.checkVisibility()); };
    const synlige = !tag || tag === 'select' ? [...document.querySelectorAll('select')].filter(ses) : [];
    const el = synlige.find(navn) || synlige.find((x) => lav(x.selectedOptions[0]?.text) === t) || synlige.find((x) => [...x.options].some((o) => lav(o.text) === t)) ||
      (${klikMaal})(null, ${JSON.stringify(p.text)}, tag, false, true, true);
    const s = el && el.closest && (el.closest('select') || el.control || el.closest('label')?.control);
    if (!s || s.tagName !== 'SELECT' || !ses(s)) return false;
    s.setAttribute('data-bmcp-fil-sel', ${JSON.stringify(merke)}); return true; })()`);
  return fundet === true ? { css: `[data-bmcp-fil-sel="${merke}"]`, merke } : { css: null, merke: null };
}

async function dropFileOnTarget(tabId, selector, files) {
  const fileList = Array.isArray(files) ? files : [files];

  // Sweep any stale tags from previous failed runs before tagging fresh
  await debuggerEval(tabId, `(() => {
    document.querySelectorAll('[data-bmcp-drop-tag]').forEach(el => el.removeAttribute('data-bmcp-drop-tag'));
  })()`);

  // Strategy 1: search subtree (and 2 ancestor levels) for a file input — even if hidden
  const inputJson = await debuggerEval(tabId, `(() => {
    const target = document.querySelector(${JSON.stringify(selector)});
    if (!target) return JSON.stringify({ found: false, error: 'target-not-found' });

    const FIL = 'input[type="file"]';
    const candidates = [];
    // R93 (Astra, maalt med sideudtrykket): et filfelt valgt direkte (#target) blev sprunget over, og soeskendet #other fik
    // filen. R94 (Astra, maalt i model): ogsaa ét felt i en faelles forælder (<div><input id=avatar><button id=add>) fik
    // filen, uden at knappen blev klikket - et felt i naerheden beviser ikke, at det er knappens. Nu kun feltet selv eller et
    // felt INDE i maalet; ellers klikkes maalet, og den filvaelger, det selv aabner, afgoer feltet (strategi 2) - ogsaa naar
    // knappen blot kalder .click() paa et skjult felt ved siden af.
    if (target.matches && target.matches(FIL)) candidates.push(target);
    if (candidates.length === 0) candidates.push(...target.querySelectorAll(FIL));
    // #67 (arasmileska, MAALT 13/10 i headless Chrome): her stod en sidste udvej - ethvert filfelt paa siden. Med en
    // «Add photo»-knap, der laver sit eget felt ved klik, fik et ANDET felt paa siden filen, og svaret var ok:true. Saa
    // filvaelger-vejen (strategi 2), som knappen selv aabner, proeves nu i stedet.
    if (candidates.length === 0) return JSON.stringify({ found: false });

    // Tag the first viable input with a unique data-attribute so we can re-query reliably
    const tag = '__bmcp_drop_target_' + Math.random().toString(36).slice(2, 10);
    candidates[0].setAttribute('data-bmcp-drop-tag', tag);
    return JSON.stringify({ found: true, tag, accept: candidates[0].accept || '', multiple: !!candidates[0].multiple,
      input: (${filFeltNavn.toString()})(candidates[0]) });
  })()`);

  const inputInfo = JSON.parse(inputJson);

  if (inputInfo.found) {
    const taggedSel = `[data-bmcp-drop-tag="${inputInfo.tag}"]`;
    let result;
    let caughtError;
    try {
      await debuggerAttach(tabId);
      const docResult = await cdpSend(tabId, 'DOM.getDocument', {});
      const queryResult = await cdpSend(tabId, 'DOM.querySelector', {
        nodeId: docResult.root.nodeId,
        selector: taggedSel,
      });
      if (queryResult.nodeId) {
        await debuggerEval(tabId, `(${armerFilSkiftISiden.toString()})(document.querySelector(${JSON.stringify(taggedSel)}), ${JSON.stringify(inputInfo.tag)})`).catch(() => {});
        await cdpSend(tabId, 'DOM.setFileInputFiles', {
          nodeId: queryResult.nodeId,
          files: fileList,
        });
        // Laeses HER, mens maerket stadig sidder - `finally` nedenfor fjerner det.
        const vedhaeftet = await laesVedhaeftedeFiler(tabId, taggedSel);
        const skift = await debuggerEval(tabId, `(${laesFilSkiftISiden.toString()})(${JSON.stringify(inputInfo.tag)})`)
          .then((j) => (j ? JSON.parse(j) : null)).catch(() => null);
        result = fildSvar(vedhaeftet, fileList,
          { method: 'hidden-input', files: fileList, accept: inputInfo.accept, input: inputInfo.input }, skift);
      }
    } catch (e) {
      caughtError = e?.message || String(e);
    } finally {
      // Always remove the tag attribute — success or failure
      try {
        await debuggerEval(tabId, `(() => {
          const el = document.querySelector(${JSON.stringify(taggedSel)});
          if (el) el.removeAttribute('data-bmcp-drop-tag');
        })()`);
      } catch {}
    }
    if (result) return result;
    if (caughtError) {
      const filAdgang = await filAdgangsSvar(caughtError);
      if (filAdgang) return { ok: false, method: 'hidden-input', ...filAdgang, ...await faneFelter(tabId) };
      return {
        ok: false,
        error: 'setFileInputFiles-failed',
        detail: caughtError,
      };
    }
  }

  // Strategy 2 (v1.27): intercept the NATIVE OS file chooser.
  //
  // Sites like Google Ads never put an <input type="file"> in the DOM — clicking
  // their "choose a file" control opens the OS dialog directly, which no browser
  // automation can reach. Page.setInterceptFileChooserDialog makes Chrome fire
  // Page.fileChooserOpened instead of showing that dialog, and the event carries
  // the backendNodeId of the element that requested it. DOM.setFileInputFiles
  // accepts a backendNodeId, so we can satisfy the request programmatically.
  //
  // Order matters: interception must be armed BEFORE the click that opens the
  // chooser, otherwise the OS dialog is already up and the event never fires.
  const dokFoer = await hovedLoader(tabId);
  const chooserResult = await interceptFileChooser(tabId, selector, fileList);
  if (chooserResult) return chooserResult;
  const dokNu = dokFoer && await hovedLoader(tabId);
  if (dokNu && dokNu !== dokFoer) {
    return { ok: false, error: 'page-changed', maybe_landed: true, ...await faneFelter(tabId),
      note: 'The click on the target opened another page instead of a file chooser, so the file was not given to anything. Read the page before going on.' };
  }

  // A drop zone with no file input and no chooser: simulate the drop. Only reached for files the server has already allowed.
  const drop = await slipFiler(tabId, selector, fileList);
  if (drop) return drop;

  // #67: filfelterne andre steder paa siden naevnes, men faar ikke filen - kun agenten kan vide, om et af dem er det rigtige.
  const andre = await debuggerEval(tabId, `JSON.stringify([...document.querySelectorAll('input[type="file"]')].slice(0, 10).map(${filFeltNavn.toString()}))`)
    .then((j) => JSON.parse(j || '[]')).catch(() => []);
  return {
    ok: false,
    error: 'no-file-input-found',
    hint: 'No <input type="file"> at the target, and clicking the target opened no file chooser. A simulated drag and drop was not accepted either (nothing handled dragover there). Check the selector, or ask the user to drag the file in.' +
      (andre.length ? ' The page has other file inputs, listed in other_file_inputs. None of them got the file, because nothing ties them to this target. If one is the right field, pass its `selector` - a CSS selector that matched that field alone when the tool looked, or null when none did.' : ''),
    ...(andre.length ? { other_file_inputs: andre } : {}),
  };
}

// Et filfelt beskrevet, saa agenten kan se HVILKET felt der fik filen (#67). `selector` er en gyldig CSS-selector, der
// rammer netop dette felt (id, name, eller en sti af :nth-of-type fra naermeste forfader med id) - ellers null, fx for et
// felt uden for dokumentet. `description` siger altid hvor det er. R93 (Astra og Opus, maalt): beskrivelsen blev sendt som
// selector («Uncaught»), og de skjulte felter paa X og Facebook har typisk hverken id eller name. Selvstaendig.
function filFeltNavn(i) {
  const alle = [...document.querySelectorAll('input[type="file"]')];
  const nr = alle.indexOf(i);
  const hvor = nr >= 0 ? 'file input ' + (nr + 1) + ' of ' + alle.length + ' on the page'
    : 'a file input the page\'s document does not list (outside the document, or inside a shadow root)';
  const rammer = (sel) => { try { const m = document.querySelectorAll(sel); return m.length === 1 && m[0] === i; } catch (e) { return false; } };
  let selector = null;
  if (nr >= 0) {
    const kandidater = [];
    if (i.id) kandidater.push('#' + CSS.escape(i.id));
    if (i.name) kandidater.push('input[type="file"][name="' + CSS.escape(String(i.name)) + '"]');
    // Stien fra naermeste forfader med id, og - hvis det id ikke er entydigt (R94, Opus) - hele stien fra <html>.
    const sti = (medId) => {
      const dele = [];
      for (let n = i; n && n.nodeType === 1; n = n.parentElement) {
        if (medId && n !== i && n.id) { dele.unshift('#' + CSS.escape(n.id)); break; }
        let k = 1;
        for (let b = n.previousElementSibling; b; b = b.previousElementSibling) if (b.tagName === n.tagName) k++;
        dele.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + k + ')');
      }
      return dele.join(' > ');
    };
    kandidater.push(sti(true), sti(false));
    selector = kandidater.find(rammer) || null;
  }
  return { selector, description: hvor + (i.id ? ', id "' + i.id + '"' : '') + (i.name ? ', name "' + i.name + '"' : '') };
}

// Arms Page.fileChooserOpened, clicks the trigger, and fulfils the chooser with
// the given files. Returns null if no chooser opened (so the caller can fall
// through to its own error), or a result object on success/explicit failure.
async function interceptFileChooser(tabId, selector, fileList) {
  try {
    await debuggerAttach(tabId);
    await cdpSend(tabId, 'Page.enable', {});
    await cdpSend(tabId, 'DOM.enable', {});
    await cdpSend(tabId, 'Page.setInterceptFileChooserDialog', { enabled: true });
  } catch (e) {
    return null; // interception unavailable — let caller report the original error
  }

  try {
    return await new Promise((resolve) => {
      let settled = false, timer;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        chrome.debugger.onEvent.removeListener(listener);
        clearTimeout(timer);
        resolve(value);
      };

      const listener = (source, method, eventParams) => {
        if (source.tabId !== tabId || method !== 'Page.fileChooserOpened') return;
        // The files are on their way in: from here a deadline answers unknown, and the caller must not try another way (null).
        const uvist = () => finish({ ok: false, error: 'file-chooser-unconfirmed', maybe_landed: true, method: 'native-chooser-intercepted',
          note: 'The page opened its file chooser and the files were sent to it, but Chrome did not confirm in time. They may be attached: check the page ' +
            'before trying again.' });
        clearTimeout(timer);
        timer = setTimeout(uvist, 12000);
        const backendNodeId = eventParams?.backendNodeId;
        if (!backendNodeId) {
          faneFelter(tabId).then((f) => finish({ ok: false, error: 'file-chooser-without-node', detail: 'Chrome fired fileChooserOpened but supplied no backendNodeId.', note: 'The dialog exists, but not as an element in the page, so it cannot be filled from here. If you have desktop-level tools in this session (an OS automation MCP server such as computer-mcp), that dialog is theirs to drive.', ...f }));
          return;
        }
        // #67: ogsaa her afgoer feltet svaret, ikke kvitteringen - og en side, der laeser filen og rydder feltet, ses.
        // Feltet er tit skabt af knappen og ligger uden for dokumentet, saa det naas gennem sin node, ikke en selector.
        // Funktionerne sendes som kildetekst i selve kaldet (ingen eval i siden, saa en streng CSP stopper det ikke).
        const iFeltet = async (kilde, noegle) => {
          const { object } = await cdpSend(tabId, 'DOM.resolveNode', { backendNodeId });
          const r = await cdpSend(tabId, 'Runtime.callFunctionOn', { objectId: object.objectId, returnByValue: true,
            functionDeclaration: `function (key) { return (${kilde})(this, key); }`, arguments: [{ value: noegle }] });
          return r?.result?.value;
        };
        const LAES_FELTET = `(el, key) => JSON.stringify({ antal: el.files ? el.files.length : 0,
          navne: el.files ? [...el.files].map((f) => f.name) : [], input: (${filFeltNavn.toString()})(el),
          skift: JSON.parse((${laesFilSkiftISiden.toString()})(key) || 'null') })`;
        const noegle = '__bmcp_valg_' + Math.random().toString(36).slice(2, 10);
        const armeret = iFeltet(armerFilSkiftISiden.toString(), noegle).catch(() => false);
        armeret.then(() => cdpSend(tabId, 'DOM.setFileInputFiles', { backendNodeId, files: fileList }))
          .then(async () => {
            const laest = await iFeltet(LAES_FELTET, noegle).then((j) => JSON.parse(j)).catch(() => null);
            finish(fildSvar(laest && { antal: laest.antal, navne: laest.navne }, fileList,
              { method: 'native-chooser-intercepted', files: fileList, mode: eventParams.mode, ...(laest ? { input: laest.input } : {}) },
              laest && laest.skift));
          })
          .catch(async e => {
            if (erCdpFrist(e)) return uvist();
            const m = e?.message || String(e);
            const filAdgang = await filAdgangsSvar(m);
            finish(filAdgang ? { ok: false, method: 'native-chooser-intercepted', ...filAdgang, ...await faneFelter(tabId) } :{ ok: false, error: 'setFileInputFiles-failed', detail: m });
          });
      };
      chrome.debugger.onEvent.addListener(listener);

      // 8s: the click is local, so the chooser opens within a frame or two.
      // A longer wait would just stall the caller when the element opens no dialog.
      timer = setTimeout(() => finish(null), 8000);

      // Click the trigger so the page asks for the chooser. Real mouse events —
      // a synthetic .click() does not always reach the file-picker code path.
      (async () => {
        const el = await resolveElement(tabId, selector);
        if (!el) { finish({ ok: false, error: 'trigger-not-found', detail: selector }); return; }
        await debuggerClick(tabId, el.x, el.y);
      })().catch(e => finish({ ok: false, error: 'trigger-click-failed', detail: e?.message || String(e) }));
    });
  } finally {
    try { await cdpSend(tabId, 'Page.setInterceptFileChooserDialog', { enabled: false }); } catch {}
  }
}

// ── Command Dispatcher ──────────────────────────────────────────────────────

// ── Agentens JavaScript: KUN gennem chrome.debugger (1.31.0) ─────────────────────────────────────────────────────────────
// Chrome Web Stores MV3-regler: kode, der ikke ligger i pakken, maa kun koeres gennem et API, der er lavet til det (Debugger
// API eller User Scripts API), og «exemptions apply solely to the specific section of code covered by these APIs». Til og med
// 1.30.3 gik browser_execute_script foerst gennem chrome.scripting og en streng kompileret i ISOLATED og MAIN, og
// browser_select_frame kun den vej (R129b, Astra og Opus uafhaengigt). Nu gaar begge vaerktoejer gennem Runtime.evaluate i
// sidens eller framens standardkontekst: koden ser sidens egne globale variabler som i MAIN, og sidens CSP stopper den ikke.
// Ingen streng kompileres i udvidelsen selv (test/agentkode-debugger.test.mjs holder det fast).
const FRAME_TEKST_UDTRYK = 'document.body.innerText.slice(0, 5000)';
const AGENTKODE_KASTEDE = 'The code threw an error (or did not compile). It is not run again automatically: anything it did before the error has already happened.';

// Fejlen fra Runtime.evaluate (exceptionDetails) som besked og navn - samme form som en fanget Error: «boom», «TypeError».
function agentKodeFejl(ex) {
  const e = (ex && ex.exception) || {};
  const navn = e.className || undefined;
  if (typeof e.description === 'string' && e.description) {
    let besked = e.description.split('\n')[0];
    if (navn && besked.startsWith(navn + ': ')) besked = besked.slice(navn.length + 2);
    return { besked, navn };
  }
  if ('value' in e) return { besked: String(e.value), navn };   // throw 'tekst' eller et tal
  return { besked: (ex && ex.text) || 'Script exception', navn };
}

// R137: serveren venter selv 15 s laengere end dette budget paa de to vaerktoejer (KALD_FRIST_MS + AGENTKODE_MARGEN_MS i
// mcp-server/index.js): maalt 19/10 naaede svaret ved budgettet ikke serveren inden 30 s, naar en side navigerede 50-200
// gange i sekundet. Faar serveren alligevel intet svar, svarer den selv no-answer med sent:'unknown'.
// Hele vaerktoejskaldet har serverens standardbudget (SERVER_FRIST_MS minus svarets hjemrejse), regnet fra udvidelsen MODTOG kaldet
// (onMessage, foer sessionsgendannelse og adoption). R132/R133 (Astra): fristen gaelder forarbejdet, den sidste
// afsendelseskontrol (efter tilslutningen i cdpSend) og svaret; oprydningen koerer videre efter svaret uden at holde det.
// R134 (Astra): trin-for-trin-fristerne kunne ikke holde svaret inden for budgettet - tilslutning, gentilslutning,
// sessionsgendannelse, getSessionTab og getAllFrames kan vente uden graense. Derfor ét ydre Promise.race om hele kaldet
// (onMessage, AGENTKODE_METODER): naar budgettet er brugt, svares der straks og sandt om, hvorvidt agentkoden er sendt.
// En vagt { sendt, lukket } foelger kaldet: cdpSend saetter sendt lige foer agentkoden gaar til Chrome, og racen saetter
// lukket, naar den har svaret - derefter sender cdpSend aldrig agentkoden. budget er et objekt, saa proever kan korte det.
const AGENTKODE_FRIST = { budget: SERVER_FRIST_MS - SVARETS_HJEMREJSE_MS };
const AGENTKODE_METODER = new Set(['execute_script', 'select_frame']);
function agentKodeSlut(start) { return start + AGENTKODE_FRIST.budget; }

// kontekst: {} = hovedsidens standardkontekst; { sessionId, uniqueContextId } = en bestemt frame (sessionId for en OOPIF).
// R133 (Astra): CDP's numeriske executionContextId kan genbruges paa tvaers af processer ved navigation; uniqueContextId kan
// ikke, og et forsvundet svarer «uniqueContextId not found» (maalt 19/10, Chrome 155) i stedet for at ramme en anden kontekst.
// slut: kaldets sluttid (agentKodeSlut); uden det faar koden cdpFrist's frist.
async function koerAgentKode(tabId, kode, { sessionId = null, uniqueContextId = null } = {}, slut = null, vagt = null) {
  const p = { expression: '(' + kode + '\n)', returnByValue: true, awaitPromise: true };
  if (uniqueContextId != null) p.uniqueContextId = uniqueContextId;
  // R135 (Astra): «sendt» er ét sted - vagten, som cdpSend saetter LIGE foer Runtime.evaluate gaar til Chrome (efter cdpSends
  // egen tilslutning). En lokal markering foer cdpSend sagde «MAY already have run», naar den tilslutning fejlede og intet
  // var sendt. Uden en ydre vagt faar kaldet sin egen.
  const v = vagt || { sendt: false, lukket: false };
  let raw, fejl = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await debuggerAttach(tabId);
      if (slut != null && slut - Date.now() <= 0) { fejl = 'the call had used its time before the code could be sent'; break; }
      // The code itself may open a dialog (confirm): Chrome then holds the answer until it is answered, so look for the box meanwhile.
      const foer = dialogFaner.get(tabId)?.boks || null;
      let faerdig = false;
      const kald = cdpSend(tabId, 'Runtime.evaluate', p, sessionId, slut, v).finally(() => { faerdig = true; });
      const ro = kald.catch(() => {});
      while (!faerdig) {
        const boks = v.sendt ? nyUbesvaretBoks(tabId, foer) : null;
        if (boks) {
          return { ok: false, error: 'dialog-open', sent: true, maybe_landed: true, tab_id: tabId, ...dialogFelter(boks),
            dialog_open: { type: boks.type, message: boks.message },
            note: 'The code was sent and a dialog opened while it ran. The page and the code are paused until it is answered: ' +
              'call browser_handle_dialog (accept or dismiss) now, then check the page. Do not run the code again blindly.' };
        }
        let ur;
        await Promise.race([ro, new Promise((r) => { ur = setTimeout(r, 40); })]);
        clearTimeout(ur);
      }
      raw = await kald;
      break;
    } catch (e) {
      fejl = String(e?.message || e);
      // R132 (maalt i Opus' karrusel): forsvandt konteksten, foer Chrome slog den op, er udtrykket aldrig oversat eller
      // koert - V8 afviser kaldet ved opslaget. Saa er intet koert, og kalderen maa gerne proeve igen.
      if (/Cannot find context with specified id|uniqueContextId not found/i.test(fejl)) { v.sendt = false; break; }
      // MAALT 10/9 af Astra: faldt debuggeren af EFTER at koden var sendt, koerte en gentagelse BRUGERENS kode igen - op til
      // fire gange. Vi kan ikke se, om et vilkaarligt script muterer. Er det sendt, gentages det ikke; kun en fejl FOER
      // afsendelsen proeves igen. (Samme regel som for Runtime.evaluate i cdpSend.)
      if (v.sendt) break;
      if (e && e.ikkeSendt) break;   // tiden slap op foer afsendelsen
      if (!/detach|attach|gone|given id|not attached/i.test(fejl)) break;
    }
    await new Promise((r) => setTimeout(r, 200 + attempt * 200));
  }
  const sendt = v.sendt;
  if (raw && raw.exceptionDetails) {
    const { besked, navn } = agentKodeFejl(raw.exceptionDetails);
    return { ok: false, error: besked, ...(navn ? { name: navn } : {}), method: 'debugger', note: AGENTKODE_KASTEDE };
  }
  // FIX (2026-07-16): paa nogle sider falder debuggeren af midt i kaldet, og sendCommand svarer `undefined` i stedet for at
  // afvise. Et svar UDEN result er derfor ikke et tomt resultat. Et result af typen undefined er derimod kodens eget svar.
  if (raw && raw.result) return { result: raw.result.value, method: 'debugger' };
  if (!sendt) {
    const e = new Error('The code was not run (nothing was sent): ' + (fejl || 'the Chrome debugger could not attach to the tab'));
    e.ikkeSendt = true;
    throw e;
  }
  throw new Error('The code was sent to the page, but no answer came back (' + (fejl || 'empty debugger response: ' + JSON.stringify(raw)) +
    '). It MAY already have run. It is not repeated automatically - call again only if it is safe to run twice.');
}

// ── Hvilken debugger-frame ER udvidelsens frame? Et engangsmaerke i framens dokument (R132, Astra og Opus) ───────────────
// 866c49a parrede paa adresse og position, 5b66c97 paa placering (plads i window.frames). Begge kunne koere agentens kode i
// en SOESKENDE-frame med et normalt svar: Chromium melder OOPIF-maal i en udokumenteret raekkefoelge, og en side, der
// fjerner én frame og tilfoejer en anden mellem de to maalinger, giver en anden frame samme plads (Opus' karrusel, maalt i
// Chrome: 4-31 af 40 forkerte ved 26-261 udskiftninger i sekundet). Placering er ikke identitet.
// Nu er beviset et tilfaeldigt engangsmaerke:
//   1. udvidelsen saetter maerket i udvidelsens ISOLATED-verden i netop den valgte frame (chrome.scripting, frameIds) -
//      Chrome selv vaelger dokumentet ud fra udvidelsens frameId;
//   2. debuggeren ser udvidelsens egen isolerede verden i hver frame (Runtime.executionContextCreated, type isolated, origin
//      chrome-extension://<vores id>; maalt 19/10 i Chrome 155, ogsaa i OOPIF og i lukkede shadow roots) og spoerger hver af
//      dem, om den har maerket (callFunctionOn med maerket som ARGUMENT - ingen streng bygges);
//   3. kun den kontekst, der har maerket, er det dokument; agentens kode koerer i samme frames standardkontekst (isDefault)
//      fra samme melding. Maerket fjernes bagefter.
// Siden kan hverken se eller saette maerket: det ligger i udvidelsens isolerede verden, ikke i DOM'en.
// handling 0 = saet, 1 = har framen maerket?, 2 = fjern.
function frameMaerke(handling, maerke) {
  const m = globalThis.__bmcpFrameMaerker || (globalThis.__bmcpFrameMaerker = new Set());
  // R134 (Opus): adressen paa det dokument, maerket blev sat i - framen kan have navigeret siden getAllFrames.
  if (handling === 0) { m.add(maerke); return String(location.href); }
  if (handling === 2) { m.delete(maerke); return true; }
  return m.has(maerke);
}

function nytFrameMaerke() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// Fejl ved framevalget. varig = et nyt forsoeg giver samme svar (agenten skal ikke gaa i ring); ellers kan det hjaelpe.
function frameFejl(besked, varig) {
  const e = new Error(besked);
  e.varig = varig;
  return e;
}

// Et loefte, der hoeist maa vente til sluttiden; derefter en forbigaaende fejl (intet er sendt endnu i opslaget).
function inden(loefte, slut, hvad) {
  if (slut == null) return loefte;
  const rest = slut - Date.now();
  if (rest <= 0) return Promise.reject(frameFejl(`the call ran out of time while ${hvad}`, false));
  let ur;
  return Promise.race([loefte, new Promise((_, afvis) => { ur = setTimeout(() => afvis(frameFejl(`the call ran out of time while ${hvad}`, false)), rest); })])
    .finally(() => clearTimeout(ur));
}

async function maerkFramen(tabId, frameId, maerke, handling, slut = null) {
  try {
    const [r] = await inden(indsproejt({ target: { tabId, frameIds: [frameId] }, world: 'ISOLATED', func: frameMaerke, args: [handling, maerke] }),
      slut, 'marking the frame');
    if (!r || (handling === 0 ? typeof r.result !== 'string' : r.result !== true)) throw new Error('no answer from the frame');
    return r.result;
  } catch (e) {
    if (e && e.varig !== undefined) throw e;
    const m = String(e?.message || e);
    // «Cannot access contents of ...»: udvidelsen maa ikke koere i den frame (fx en anden udvidelses side) - varigt.
    throw frameFejl(`the extension could not mark the frame (${m})`, /cannot access|permission/i.test(m));
  }
}

// Alle kontekster i en session, som Runtime.enable melder dem. Runtime.enable melder kun de eksisterende kontekster, naar
// domaenet ikke allerede er slaaet til (maalt 19/10), saa det slaas fra foerst og fra igen bagefter; en kontekst kan stadig
// bruges efter Runtime.disable (maalt 19/10). chrome.debugger lover ikke, at haendelserne kommer foer svaret, saa der ventes,
// til der ikke kommer flere. executionContextsCleared (R133, Astra) toemmer listen: alle kendte kontekster er vaek.
async function konteksterISession(tabId, sid, slut = null) {
  const ctx = new Map();
  const lyt = (kilde, metode, ep) => {
    if (kilde.tabId !== tabId || (kilde.sessionId || null) !== sid) return;
    if (metode === 'Runtime.executionContextCreated' && ep && ep.context) ctx.set(ep.context.id, ep.context);
    if (metode === 'Runtime.executionContextDestroyed' && ep) ctx.delete(ep.executionContextId);
    if (metode === 'Runtime.executionContextsCleared') ctx.clear();
  };
  chrome.debugger.onEvent.addListener(lyt);
  try {
    await cdpSend(tabId, 'Runtime.disable', {}, sid, slut).catch(() => {});
    await cdpSend(tabId, 'Runtime.enable', {}, sid, slut);
    let foer = -1;
    for (let i = 0; i < 10 && ctx.size !== foer && (slut == null || Date.now() + 50 < slut); i++) {
      foer = ctx.size;
      await new Promise((r) => setTimeout(r, 50));
    }
  } finally {
    chrome.debugger.onEvent.removeListener(lyt);
    // Oprydning: ikke bundet af kaldets sluttid (intet agentarbejde), og den holder ikke svaret, hvis den haenger.
    cdpSend(tabId, 'Runtime.disable', {}, sid).catch(() => {});
  }
  return [...ctx.values()];
}

// Frames fra andre domaener (OOPIF) er egne maal i debuggeren. Target.setAutoAttach med flatten:true (Chrome 125+)
// tilslutter dem som sessioner under fanens tilslutning og melder dem med Target.attachedToTarget - ogsaa inde i hinanden.
// Auto-attach slaas foerst fra: staar det allerede til, melder Chrome ikke de tilsluttede igen (maalt 19/10).
// Ét niveau ad gangen, alle sessioner paa niveauet samtidig (R133, Opus G: 45 fremmede frames tog 2,5-2,8 s, og et loft paa 40
// sessioner lod frames i de fremmede frames' egne fremmede boern ude). R134 (Astra): et loft paa 500 gav en falsk permanent
// fejl - det er fjernet; kun kaldets tid begraenser soegningen, og en soegning, der ikke blev faerdig, er forbigaaende.
async function tilknytFremmedeFrames(tabId, slut = null) {
  const alle = [];
  let niveau = [null];
  await cdpSend(tabId, 'Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }, null, slut).catch(() => {});
  while (niveau.length) {
    const nye = [];
    const fra = new Set(niveau);
    const lyt = (kilde, metode, ep) => {
      if (kilde.tabId !== tabId || !fra.has(kilde.sessionId || null) || metode !== 'Target.attachedToTarget') return;
      if (ep && ep.sessionId && ep.targetInfo && ep.targetInfo.type === 'iframe') nye.push(ep.sessionId);
    };
    chrome.debugger.onEvent.addListener(lyt);
    try {
      await Promise.all(niveau.map((sid) => cdpSend(tabId, 'Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid, slut).catch(() => {})));
      await inden(new Promise((r) => setTimeout(r, 100)), slut, 'attaching frames from other sites');   // haendelserne naar udvidelsen hver for sig
    } finally {
      chrome.debugger.onEvent.removeListener(lyt);
    }
    alle.push(...nye);
    niveau = nye;
  }
  return alle;
}

// Kontekster i sessionen, hvis udvidelses-verden har maerket -> [{ sid, standard }]. Opslag og koersel bruger uniqueId.
async function findMaerket(tabId, sid, maerke, slut = null) {
  const egen = 'chrome-extension://' + chrome.runtime.id;
  const ctxs = await konteksterISession(tabId, sid, slut);
  const fund = [];
  for (const c of ctxs) {
    if (!c.auxData || c.auxData.isDefault || c.origin !== egen || !c.uniqueId) continue;
    const r = await cdpSend(tabId, 'Runtime.callFunctionOn', { functionDeclaration: frameMaerke.toString(), uniqueContextId: c.uniqueId,
      arguments: [{ value: 1 }, { value: maerke }], returnByValue: true }, sid, slut).catch((e) => { if (e && e.ikkeSendt) throw frameFejl(e.message, false); return null; });
    if (!r || !r.result || r.result.value !== true) continue;
    fund.push({ sid, standard: ctxs.find((d) => d.auxData && d.auxData.isDefault === true && d.auxData.frameId === c.auxData.frameId) || null });
  }
  return fund;
}

// Fanens igangvaerende oprydning (maerke og auto-attach) fra et tidligere kald. Et nyt kald venter kort paa den, saa et sent
// «auto-attach fra» ikke kobler det nye kalds frame-sessioner af.
const fanensOprydning = new Map();

// Udvidelsens frame (webNavigation) -> { kontekst: { sessionId, uniqueContextId }, ryd, adresse }. Alle frames, ogsaa
// hovedsiden, findes ved maerket. ryd() fjerner maerket og slaar auto-attach fra igen; den afventes ikke af svaret.
async function findFrameKontekst(tabId, frames, valgt, slut = null) {
  // R135 (Astra): ogsaa hovedsiden (frame 0) faar maerket - saa er frame_url dokumentets egen adresse, og navigerer siden
  // mellem getAllFrames og koersel, er uniqueContextId vaek, og intet koeres.
  const forrige = fanensOprydning.get(tabId);
  if (forrige) await inden(forrige, slut == null ? Date.now() + 1000 : Math.min(slut, Date.now() + 1000), 'waiting for the previous call to clean up').catch(() => {});
  try { await inden(debuggerAttach(tabId), slut, 'attaching the debugger'); } catch (e) { throw frameFejl(String(e?.message || e), false); }
  const maerke = nytFrameMaerke();
  const adresse = await maerkFramen(tabId, valgt.frameId, maerke, 0, slut);
  let tilknyttet = false;
  const ryd = () => {
    const opr = (async () => {
      await maerkFramen(tabId, valgt.frameId, maerke, 2).catch(() => {});
      if (tilknyttet) await cdpSend(tabId, 'Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
    })();
    fanensOprydning.set(tabId, opr);
    opr.finally(() => { if (fanensOprydning.get(tabId) === opr) fanensOprydning.delete(tabId); });
    return opr;
  };
  try {
    let fund = await findMaerket(tabId, null, maerke, slut);
    if (!fund.length) {
      tilknyttet = true;
      const sessioner = await tilknytFremmedeFrames(tabId, slut);
      fund = (await Promise.all(sessioner.map((sid) => findMaerket(tabId, sid, maerke, slut)))).flat();
    }
    if (fund.length > 1) throw frameFejl(`${fund.length} debugger contexts carry the frame's mark (frame ${valgt.frameId})`, false);
    if (!fund.length) throw frameFejl(`frame ${valgt.frameId} (${valgt.url}) was not found in the debugger (it may have navigated or closed)`, false);
    if (!fund[0].standard || !fund[0].standard.uniqueId) throw frameFejl(`the frame has no default execution context in the debugger (frame ${valgt.frameId})`, false);
    return { kontekst: { sessionId: fund[0].sid, uniqueContextId: fund[0].standard.uniqueId }, ryd, adresse };
  } catch (e) {
    ryd().catch(() => {});
    throw e;
  }
}

// 1.37 (row 8.1, MAC-M24): what the tab guard in the server (mcp-server/fane-loft.js) asks about this session's own tabs, and nothing
// else. A tab is read only when Chrome says it sits in the session's own tab group NOW (tab.groupId === session.groupId, read from Chrome
// for each tab) and the session lists it. `session.tabIds` alone is not enough: nothing removes a tab from it when the person drags the tab
// out of the group, and after a Chrome restart a stored id can be one of the person's own tabs. Round 2b: a tab in a window the session
// opened ITSELF (browser_navigate with eget_vindue; such a tab is in no group, see addTabToSession) counts too, as long as the session lists
// it and Chrome still shows it in that window (faneErSessionens); a tab the person has dragged out to another window does not. A session
// with neither a group nor a window of its own is not looked at, and neither is a tab where the person has cancelled the debugger bar
// (annulleretAfBrugeren).
// Per tab: ProcessTime (CPU seconds of its renderer process, which the server matches to Chrome's process list) and JSHeapUsedSize, both
// from Performance.getMetrics through chrome.debugger. No new permission. MEASURED 14/12: Runtime.getHeapUsage is refused for an
// extension, and getMetrics sees the JavaScript heap only (not pictures, canvas or video), which is why the server reads the renderer's
// memory itself and the heap here is only the fallback where it cannot.
const FANE_MAAL_FRIST_MS = 3000;
const FANE_MAAL_MAKS = 30;
// Is this tab the session's own, as Chrome shows it NOW? In the session's tab group, or (a tab in a window the session opened itself) listed
// by the session and in one of those windows. Used by the guard's question AND by its close (require_group), so both agree.
function faneErSessionens(session, tabId, fane) {
  if (session.groupId != null && fane.groupId === session.groupId) return true;
  return session.tabIds.has(tabId) && !!session.egneVinduer && session.egneVinduer.has(fane.windowId);
}
async function faneMaal(port) {
  const session = getSession(port);
  const tabs = [];
  if (session.groupId == null && !session.egneVinduer.size) return { ok: true, tabs };
  await annulleretKlar;
  await Promise.all([...session.tabIds].slice(0, FANE_MAAL_MAKS).map(async (tabId) => {
    let fane;
    try { fane = await chrome.tabs.get(tabId); } catch { return; }   // gone: list_tabs is the one that forgets it
    if (!faneErSessionens(session, tabId, fane)) return;   // not in the session's own group or window: not ours to read, whatever the list says
    if (annulleretAfBrugeren.has(tabId) && !debuggerAttached.has(tabId)) return;   // the person said no to the debugger bar
    const post = { tab_id: tabId, title: String(fane.title || '').slice(0, 200), url: String(fane.url || '').slice(0, 500) };
    try {
      await debuggerAttach(tabId, { forsoeg: 1 });
      await cdpMedFrist(tabId, 'Performance.enable', {}, null, FANE_MAAL_FRIST_MS);
      let svar;
      try { svar = await cdpMedFrist(tabId, 'Performance.getMetrics', {}, null, FANE_MAAL_FRIST_MS); }
      finally { cdpMedFrist(tabId, 'Performance.disable', {}, null, FANE_MAAL_FRIST_MS).catch(() => {}); }
      const maal = new Map((svar?.metrics || []).map((m) => [m.name, m.value]));
      if (Number.isFinite(maal.get('ProcessTime'))) post.process_time = maal.get('ProcessTime');
      if (Number.isFinite(maal.get('JSHeapUsedSize'))) post.js_heap_used = maal.get('JSHeapUsedSize');
    } catch (e) {
      post.error = String(e?.message || e).slice(0, 200);
    }
    tabs.push(post);
  }));
  tabs.sort((a, b) => a.tab_id - b.tab_id);
  return { ok: true, tabs };
}

// ── The map of the page · browser_snapshot (1.37, row 2.5a) ────────────────────────────────────────────────────────────────────────
// A list of what an agent can act on in the page's own document (frame 0): per element a role, a name and a CSS selector that browser_click resolves to
// exactly that element (it is checked in the page before it is handed out). Read only, and the extension's own code: it runs in the ISOLATED world (the page
// cannot see it or change what it reads) and the agent's own JavaScript is not involved, so it does NOT mark the document as used (agentKodeDok) and a
// card for a secret can still be asked for afterwards. A tab that browser_fill_secret or browser_secret_to_keychain has locked is refused before this runs
// (LAESELAAS_METODER), so nothing is read from it. On top of that, a field that looks like a password, a one-time code or a card number (the same two patterns the
// keychain tool uses, plus SNAPSHOT_FOELSOM_EKSTRA) is listed with sensitive: true and its value is not even read; a value is read only from an ordinary field.
// A value that has the shape of a key is not handed out whatever the field is called (round 2, F1), and neither is a name, an address or a selector that has one. The
// shapes are the ones the network reader above hides, and no list of the map's own (round 3, N1): NET_KENDT_NOEGLE, NET_JWT, NET_BEARER, a password in an address and
// a long segment after /reset/, /verify/, /magic/ and the like. Those are the shapes. The reader also hides by NAME (SECRET_KEY=…, password: …, ?token= in an address, a
// Cookie: line, ;jsessionid=), and the map takes that from the reader itself and not from a list of its own either: every value, name, address and selector it keeps is
// handed to netRensFritekst (snapshotEfterpas), and what that changes is not handed out (round 4, P1). A code typed one character per box is sensitive in every box, two
// characters only as a group of three or more boxes with no names of their own, and a box next to one that says one-time-code is one too (F4, N2, K1). A selector never
// carries the query, the fragment or the path parameters of an address (F2), and a label never hands out the text that stands in the field inside it (F3).
const SNAPSHOT_STD = 200;
// Words of other languages and shorter forms than the two patterns of the keychain tool: «kode», «engangskode», «CPR», «MitID», «key», «pass», «lösenord».
// A false hit only hides a value.
const SNAPSHOT_FOELSOM_EKSTRA = /kode|code|engangs|\bcpr\b|mitid|nemid|n[øo]gle|token|secret|\bpin\b|cvv|cvc|kort|card|iban|konto|passw|pwd|key(?!words?|board)|pass\b|\bpw\b|\bmdp\b|cc[-_]?num|\bpan\b|l[öo]sen|wachtwoord|contrase|mot de passe|passord/i;
// The shapes of a key, as [source, flags] pairs for the page function (a RegExp does not survive being sent to a page): the network reader's own constants, not copies.
const SNAPSHOT_NOEGLEFORMER = [NET_KENDT_NOEGLE, NET_JWT, NET_BEARER, NET_BRUGER_KODE, NET_STI_LED].map((re) => [re.source, re.flags.replace(/[gy]/g, '')]);

// The second look (round 4, P1), in the service worker, where the network reader is: every text the page function kept is given to netRensFritekst, the same function
// that cleans a network answer. What it changes is not handed out: a value becomes sensitive and is dropped, a name gets the reader's own cleaned text, an address is
// dropped, and a selector becomes null (counted: the return value). A selector holds its texts in quotes (aria-label="…", data-testid="…"), which the reader reads as
// one pair, so each quoted text is tried by itself as well. A value with line breaks is also looked at as it stood in the page (raa), because the reader reads line by line.
// Cost (K4): a page can make an id or an address as long as it likes, and the reader costs about 60 steps for each character. A text it cannot afford is not looked at and
// not handed out: a selector over 400 characters (the length the page function itself stops at), an address over 2000 (the window of the shapes) and the lines of values
// beyond 20000 characters in all.
function snapshotEfterpas(elementer) {
  const aendrer = (t, maks = 2000) => typeof t === 'string' && t !== '' && (t.length > maks || netRensFritekst(t) !== t);
  const iSelector = (sel) => typeof sel === 'string'
    && (aendrer(sel, 400) || [...sel.matchAll(/=\x22((?:\\.|[^\x22\\])*)\x22\]/g)].some((m) => aendrer(m[1].replace(/\\(.)/g, '$1'))));
  let raaRest = 20000, nulstillet = 0;
  for (const e of elementer) {
    const raa = e.raa;   // the value with its line breaks, from the page function (see there): looked at as well, never handed out
    delete e.raa;
    const raaAendrer = typeof raa === 'string' && ((raaRest -= raa.length) < 0 || aendrer(raa));
    if (aendrer(e.value) || raaAendrer) { delete e.value; e.sensitive = true; }
    if (aendrer(e.name)) e.name = netRensFritekst(e.name);
    if (aendrer(e.href)) delete e.href;
    if (iSelector(e.selector)) { e.selector = null; nulstillet += 1; }
  }
  return nulstillet;
}

// Runs in the page's ISOLATED world, serialized by chrome.scripting.executeScript (it uses nothing from this file; the patterns come as text).
function snapshotSide(maks, rodVaelger, foelsomKilde, autoKilde, ekstraKilde, noegleFormer) {
  const foelsomRe = new RegExp(foelsomKilde, 'i'), autoRe = new RegExp(autoKilde, 'i'), ekstraRe = new RegExp(ekstraKilde, 'i');
  // The shapes of a key, as [source, flags] pairs (a lone pattern as text is one pair): what has one is never handed out. A shape is looked for in the first 2000
  // characters of a text only, so a hostile page cannot make the map slow (round 3, K4); the shapes themselves have no backtracking that grows with the length.
  const noegleRe = (Array.isArray(noegleFormer) ? noegleFormer : noegleFormer ? [[String(noegleFormer), '']] : []).map(([kilde, flag]) => new RegExp(kilde, flag));
  // Row 9.5b: the known prefixes that the network reader's shapes do not all have (xapp-, shpat_, shpss_, pat-, AKIA ...) stand here, so a text, a name, an address and a
  // selector that starts with one is looked at like the others; and the shape of a key with no prefix at all (noegleOrd below). ONE word (no space at all) of 20 or more
  // characters from A-Z a-z 0-9 _ - . / + = : with letters AND digits, or a word of 12 or more that starts with a prefix. A sentence has spaces, a long word has no digit
  // and a number has no letter. A false hit costs a value or a name that is not shown (a long id); a miss puts a key in the answer.
  // An ordinary file name is not a key (almFil): «faktura_2026_12_24_kunde.pdf» on a link is what the agent must read to pick the right file. It ends in a well-known
  // ending of a document, and everything between its _ - . is a word, a number of at most 8 digits, or one short part of both (v2, Q4). A key is letters and digits mixed.
  const PRAEFIKSER = 'sk_live_|sk_test_|rk_live_|rk_test_|ghp_|github_pat_|gho_|xoxb-|xoxp-|xapp-|shpat_|shpss_|AKIA|AIza|eyJ|pat-|glpat-';
  const praefiksRe = new RegExp('(?<![A-Za-z0-9_-])(?:' + PRAEFIKSER + ')[A-Za-z0-9_\\-.\\/+=:]{8,}');
  const erNoegle = (s) => { if (!s) return false; const t = String(s).slice(0, 2000); return noegleRe.some((re) => re.test(t)) || praefiksRe.test(t); };
  const NOEGLE_ORD = /^[A-Za-z0-9_\-.\/+=:]+$/;
  const NOEGLE_PRAEFIKS = new RegExp('^(?:' + PRAEFIKSER + ')');
  const FIL_ENDELSE = /\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|md|png|jpe?g|gif|svg|webp|zip|mp[34]|mov|json|xml|html?|ics)$/i;
  const almFil = (t) => {
    if (t.length > 120 || /[\/+=:]/.test(t) || !FIL_ENDELSE.test(t)) return false;
    let blandet = 0, ord = 0;
    for (const d of t.replace(FIL_ENDELSE, '').split(/[-_.]+/)) {
      if (!d || /^[0-9]{1,8}$/.test(d)) continue;
      if (d.length <= 24 && /^(?:[A-Z]?[a-z]+|[A-Z]+|(?:[A-Z][a-z]{2,}){2,4})$/.test(d)) { if (d.length >= 3) ord += 1; continue; }
      if (d.length <= 4 && blandet === 0) { blandet += 1; continue; }
      return false;
    }
    return ord > 0;
  };
  const noegleOrd = (s) => {
    const t = String(s ?? '').trim();
    if (t.length < 12 || !NOEGLE_ORD.test(t)) return false;
    return NOEGLE_PRAEFIKS.test(t) || (t.length >= 20 && /[A-Za-z]/.test(t) && /[0-9]/.test(t) && !almFil(t));
  };
  const ligner = (s) => erNoegle(s) || noegleOrd(s);
  // ── ONE guard over every text the map hands out (round 2, F1 and F4) ──────────────────────────────────────────────────────────────────────────
  // The shapes above are looked for in each WORD of a text, not only when the whole text is a key: a word is a run of 12 or more characters from the alphabet of keys, and
  // a word with the shape of a key becomes [hidden] (a name, a label, a title, the text of a link or a button). A value with such a word is not read at all, an address with
  // one in its path has no href, and a selector with one is not used (the path of the element is). An address or a path is looked at part by part (the secret of a Slack
  // webhook is the last part of its path). A sensitive NAME=value in a name is masked in place: SECRET_KEY=REDACTED.
  // A key in groups («9f86 d081 …») is found by letters and digits alone: every key an element of the page shows is kept (at most 20), and a text that has 8 characters in a
  // row of one is not handed out. LIMIT: a key of under 12 characters, a key of under 20 with no known prefix, and a key that stands in the page's own address or title.
  const ORD_RE = /[A-Za-z0-9_\-.\/+=:]{12,}/g;
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const kendteGram = new Set();
  let kendteTal = 0;
  const kendNoegle = (k) => { const n = norm(k).slice(0, 600); if (n.length < 8 || kendteTal >= 20) return; kendteTal += 1; for (let i = 0; i + 8 <= n.length; i++) kendteGram.add(n.substr(i, 8)); };
  const baererKendt = (t) => { if (!kendteGram.size || !t) return false; const s = norm(String(t).slice(0, 2000)); for (let i = 0; i + 8 <= s.length; i++) if (kendteGram.has(s.substr(i, 8))) return true; return false; };
  // 8 characters in a row of the key stand in the text (letters and digits alone, so a key in groups counts): the text carries (a part of) the key.
  const baererNoegle = (t, n) => { const k = norm(n); if (k.length < 8 || !t) return false; const s = norm(String(t).slice(0, 2000)); for (let i = 0; i + 8 <= k.length && i < 600; i++) if (s.includes(k.slice(i, i + 8))) return true; return false; };
  const tildeling = /^([A-Za-z_][A-Za-z0-9_.-]*)=(.+)$/;
  const foelsomtNavn = (n) => foelsomRe.test(n) || ekstraRe.test(n) || autoRe.test(n);
  const foelsomTildeling = (ord) => {
    const m = tildeling.exec(ord);
    return m && foelsomtNavn(m[1]) ? m[1] : '';
  };
  const ordNoegle = (o) => {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(o) || o.charAt(0) === '/') return o.split(/[\/:]/).some((d) => d.length >= 12 && ligner(d));
    const m = tildeling.exec(o);
    if (m) return !foelsomtNavn(m[1]) && ordNoegle(m[2]);
    return ligner(o);
  };
  // A name or handle that is itself a key.
  const noegleNavn = (s) => { const t = String(s ?? '').trim(); return t.length >= 12 && NOEGLE_ORD.test(t) && ordNoegle(t); };
  const harNoegle = (s) => {
    if (s == null || s === '') return false;
    const t = String(s).slice(0, 2000);
    if (erNoegle(t) || baererKendt(t)) return true;
    for (const o of t.match(ORD_RE) || []) if (ordNoegle(o)) return true;
    return false;
  };
  // The text with each word that has the shape of a key replaced by [hidden]. A text that is nothing but hidden words is no text at all.
  const rens = (s) => {
    const t = String(s).slice(0, 2000);
    if (erNoegle(t)) return '';   // a key with a known shape (a prefix, Bearer …, a password in an address): this source of the text is given up and the next is tried
    const ud = t.replace(ORD_RE, (o) => {
      const navn = foelsomTildeling(o);
      if (navn) return navn + '=REDACTED';
      return ordNoegle(o) ? '[hidden]' : o;
    });
    if (baererKendt(ud)) return '';   // a key in groups
    return ud !== t && !ud.replace(/\[hidden\]/g, '').replace(/[^A-Za-z0-9]/g, '') ? '' : ud;
  };
  // Every text the map hands out passes here. A text with the shape of a key is looked at WHOLE (before it is cut to a name's or a value's length), so a token that
  // starts inside the cut and ends outside it is not handed out as its first part: the source is given up and the next way of naming the element is tried.
  // raa: the text is only compared with (the text of a field a name must not copy), never handed out.
  const tekst = (t, n, raa) => { let s = String(t ?? '').replace(/\s+/g, ' ').trim(); if (!raa) s = rens(s); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
  const att = (el, n) => { try { return el.getAttribute ? el.getAttribute(n) : null; } catch { return null; } };
  const navnPaa = (el) => String(el.localName || el.tagName || '').toLowerCase();
  const typeAf = (el) => String(el.type || att(el, 'type') || 'text').toLowerCase();
  const esc = (s) => String(s).replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, (c) => '\\' + c).replace(/^(-?)(\d)/, (m, d, n) => d + '\\3' + n + ' ');
  const aesc = (s) => String(s).replace(/[\u0022\\]/g, '\\$&').replace(/\n/g, '\\a ');
  const dyb = (r, s) => {   // the same lookup browser_click makes for a CSS selector: the document first, then the open shadow roots in order
    const e = r.querySelector(s);
    if (e) return e;
    for (const n of r.querySelectorAll('*')) if (n.shadowRoot) { const f = dyb(n.shadowRoot, s); if (f) return f; }
    return null;
  };
  const virker = (s, el) => { try { return dyb(document, s) === el; } catch { return false; } };
  const inde = (n, maal) => { for (let i = 0; n && i < 1000; i++) { if (n === maal) return true; n = n.assignedSlot || n.parentNode || n.host; } return false; };
  const erFelt = (n) => {
    if (!n || n.nodeType !== 1) return false;
    const t = navnPaa(n);
    if (t === 'textarea' || t === 'select' || t === 'input') return true;
    const ce = att(n, 'contenteditable');
    return ce !== null && String(ce).toLowerCase() !== 'false';
  };
  // The text of a label (or of the box aria-labelledby points to) WITHOUT what stands inside the fields in it: a textarea's text is part of its parent's
  // textContent, and the text of a field is its value, never its name (round 2, F3).
  const udenFelter = (rod0) => {
    if (!rod0 || erFelt(rod0)) return '';
    let ud = '';
    const gaa = (n, dybde) => {
      if (ud.length > 400 || dybde > 30) return;
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) ud += c.nodeValue || '';
        else if (c.nodeType === 1 && !erFelt(c)) gaa(c, dybde + 1);
      }
    };
    gaa(rod0, 0);
    return ud;
  };

  let rod = null;
  if (rodVaelger) {
    try { rod = document.querySelector(rodVaelger); } catch { return { fejl: 'invalid-selector' }; }
    if (!rod) return { fejl: 'not-found' };
  }
  const alle = [];
  let skaaret = false;
  const saml = (r) => {
    for (const el of r.querySelectorAll('*')) {
      if (alle.length >= 30000) { skaaret = true; return; }
      alle.push(el);
      if (el.shadowRoot) saml(el.shadowRoot);
    }
  };
  if (rod) { alle.push(rod); if (rod.shadowRoot) saml(rod.shadowRoot); saml(rod); } else saml(document);

  const ROLLER = new Set(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'option', 'combobox', 'listbox', 'slider', 'spinbutton', 'treeitem']);
  const FELT_ROLLER = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton', 'slider', 'file-input']);
  const rolleFor = (el) => {
    const tag = navnPaa(el);
    const eks = String(att(el, 'role') || '').trim().split(/\s+/)[0].toLowerCase();
    if (eks && ROLLER.has(eks)) return eks;
    if (tag === 'a' || tag === 'area') return att(el, 'href') != null ? 'link' : null;
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'input') {
      const t = typeAf(el);
      if (t === 'hidden') return null;
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'image' || t === 'color') return 'button';
      if (t === 'checkbox' || t === 'radio') return t;
      if (t === 'range') return 'slider';
      if (t === 'number') return 'spinbutton';
      if (t === 'search') return 'searchbox';
      if (t === 'file') return 'file-input';
      return 'textbox';
    }
    if (tag === 'select') return el.multiple || Number(el.size) > 1 ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    const ce = att(el, 'contenteditable');
    if (ce !== null && String(ce).toLowerCase() !== 'false') {
      const f = el.parentNode;
      const fce = f && f.nodeType === 1 ? att(f, 'contenteditable') : null;
      return fce !== null && String(fce).toLowerCase() !== 'false' ? null : 'textbox';
    }
    const ti = att(el, 'tabindex');
    if (att(el, 'onclick') != null || (ti != null && ti !== '' && Number(ti) >= 0)) {
      // a wrapper around a real control is not a second thing to press
      try { if (el.querySelector('a[href],button,input,select,textarea,[role="button"],[role="link"]')) return null; } catch { /* keep */ }
      return 'clickable';
    }
    return null;
  };
  const synlig = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    try { if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) return false; } catch { /* keep */ }
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return !(cs.visibility === 'hidden' || cs.visibility === 'collapse');
  };
  const daekket = (el) => {
    try {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false;   // outside the window: the click scrolls it into view first
      let h = document.elementFromPoint(x, y);
      for (let i = 0; h && h.shadowRoot && h.shadowRoot.elementFromPoint && i < 20; i++) { const d = h.shadowRoot.elementFromPoint(x, y); if (!d || d === h) break; h = d; }
      return !!h && !inde(h, el) && !inde(el, h);
    } catch { return false; }
  };
  const navnFor = (el, rolle) => {
    let n = tekst((att(el, 'aria-labelledby') || '').split(/\s+/).filter(Boolean).map((i) => udenFelter(document.getElementById(i))).join(' '), 80);
    if (n) return n;
    n = tekst(att(el, 'aria-label'), 80);
    if (n) return n;
    const tag = navnPaa(el), type = tag === 'input' ? typeAf(el) : '';
    try { if (el.labels && el.labels.length) { n = tekst(Array.from(el.labels).map((l) => udenFelter(l)).join(' '), 80); if (n) return n; } } catch { /* keep */ }
    if (type === 'button' || type === 'submit' || type === 'reset') { n = tekst(el.value || att(el, 'value'), 80) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : ''); if (n) return n; }
    if (type === 'image') { n = tekst(att(el, 'alt') || att(el, 'title'), 80); if (n) return n; }
    n = tekst(att(el, 'placeholder') || att(el, 'title'), 80);
    if (n) return n;
    if (!FELT_ROLLER.has(rolle) && tag !== 'input') {   // a field's own content is its value, never its name
      n = tekst(typeof el.innerText === 'string' && el.innerText ? el.innerText : el.textContent, 80);
      if (n) return n;
      try { const b = el.querySelector('img[alt],svg title,[aria-label]'); if (b) n = tekst(att(b, 'alt') || att(b, 'aria-label') || b.textContent, 80); } catch { /* keep */ }
      if (n) return n;
    }
    return tekst(att(el, 'name') || el.id, 80);
  };
  let forbudtNoegle = '';   // the key an element shows: no selector, name or address of that element may carry 8 characters of it (row 9.5b)
  const kandidater = (el) => {
    const tag = navnPaa(el), ud = [];
    const kort = (v) => v && String(v).length <= 80 && !noegleNavn(v);   // 9.5b: an attribute that is a key is not a handle (a false hit only gives a path selector)
    if (el.id && !noegleNavn(el.id)) ud.push('#' + esc(el.id));
    for (const a of ['data-testid', 'data-test', 'data-test-id', 'data-qa', 'data-cy']) { const v = att(el, a); if (kort(v)) ud.push(`[${a}="${aesc(v)}"]`); }
    const nm = att(el, 'name'); if (kort(nm)) ud.push(`${tag}[name="${aesc(nm)}"]`);
    const al = att(el, 'aria-label'); if (kort(al)) ud.push(`${tag}[aria-label="${aesc(al)}"]`);
    const ph = att(el, 'placeholder'); if (kort(ph)) ud.push(`${tag}[placeholder="${aesc(ph)}"]`);
    // The raw address stands in a selector, so one with a query, a fragment or a path parameter (a token, a magic link, ;jsessionid=) is not used: the path of the element is (round 2, F2).
    const hr = tag === 'a' ? att(el, 'href') : null; if (kort(hr) && !/[?#;]/.test(hr) && !erNoegle(hr)) ud.push(`a[href="${aesc(hr)}"]`);
    return ud.filter((c) => !harNoegle(c) && !baererNoegle(c, forbudtNoegle));   // round 2 (F4): no selector carries a word with the shape of a key, nor a key the page shows
  };
  const entydig = (s, el) => {
    if (!virker(s, el)) return false;
    try { return el.getRootNode && el.getRootNode() !== document ? true : document.querySelectorAll(s).length === 1; } catch { return false; }
  };
  const vaelgerFor = (el) => {
    for (const c of kandidater(el)) if (entydig(c, el)) return c;
    const dele = [];
    let n = el;
    for (let i = 0; n && n.nodeType === 1 && i < 30; i++) {
      if (i > 0) { const anker = kandidater(n).find((c) => entydig(c, n)); if (anker) { dele.unshift(anker); break; } }
      const tag = navnPaa(n), foraeldre = n.parentNode;
      let seg = tag;
      if (foraeldre && foraeldre.children) {
        const sam = Array.from(foraeldre.children).filter((c) => navnPaa(c) === tag);
        if (sam.length > 1) seg += `:nth-of-type(${sam.indexOf(n) + 1})`;
      }
      dele.unshift(seg);
      if (!foraeldre || foraeldre.nodeType !== 1) break;   // the document or a shadow root: the path starts here
      n = foraeldre;
    }
    const s = dele.join(' > ');
    return s.length <= 400 && virker(s, el) ? s : null;
  };
  // A field that takes digits, by what it says about itself: a numeric keyboard, a number or tel field, a pattern that starts with a digit class.
  const talHint = (f) => {
    const im = String(att(f, 'inputmode') || '').toLowerCase(), pm = String(att(f, 'pattern') || ''), t = navnPaa(f) === 'input' ? typeAf(f) : '';
    return im === 'numeric' || im === 'decimal' || im === 'tel' || t === 'number' || t === 'tel' || /^\s*(\[0-9\]|\\d)/.test(pm);
  };
  const sider = (f) => (f.parentNode && f.parentNode.children ? Array.from(f.parentNode.children).slice(0, 60) : []);
  // One box of a code that is typed one character per box (the digits of an SMS code): F4. Two characters per box (the pairs of a six-digit code) count only as a
  // group: three or more such boxes side by side that are not told apart by names of their own. Day, month, hour, minute, guests and MM/YY each have a name, a code's
  // boxes do not (K1).
  const talKasse = (f) => {
    const ml = Number(att(f, 'maxlength'));
    if (!(ml === 1 || ml === 2) || !talHint(f)) return false;
    if (ml === 1) return true;
    const gruppe = sider(f).filter((sk) => navnPaa(sk) === 'input' && Number(att(sk, 'maxlength')) === 2 && talHint(sk));
    if (gruppe.length < 3 || !gruppe.includes(f)) return false;
    const navne = gruppe.map((sk) => String(navnFor(sk, rolleFor(sk) || 'textbox')).toLowerCase().replace(/\d+/g, '').trim());
    return new Set(navne).size < gruppe.length;
  };
  // By what a field says about itself. It never reads the value.
  const feltFoelsomt = (f, navnF) => {
    const a = String(att(f, 'autocomplete') || '');
    return (navnPaa(f) === 'input' && typeAf(f) === 'password') || autoRe.test(a) || talKasse(f)
      || [navnF, att(f, 'name'), f.id, a, att(f, 'placeholder'), att(f, 'aria-label'), att(f, 'data-testid')].some((s) => s && (foelsomRe.test(String(s)) || ekstraRe.test(String(s)) || erNoegle(s)));
  };
  // A box of a code whose sibling says more than it does itself (N2): (1) a box of up to four characters next to a sensitive box of the same size (autocomplete
  // one-time-code stands on the first box only), and (2) a digit field with no limit of its own, or a small one, next to a box that says one-time-code (the boxes of a
  // code that JavaScript cuts to one character have no maxlength). A text field with no digit hint next to such a box (a username) is an ordinary field.
  const ligeKasse = (f) => {
    const ml = att(f, 'maxlength'), n = Number(ml);
    const lige = !!ml && n >= 1 && n <= 4, kode = navnPaa(f) === 'input' && !(n > 8) && talHint(f);
    if (!lige && !kode) return false;
    for (const sk of sider(f)) {
      if (sk === f || navnPaa(sk) !== 'input') continue;
      if (kode && /(^|\s)one-time-code(\s|$)/i.test(String(att(sk, 'autocomplete') || ''))) return true;
      if (lige && att(sk, 'maxlength') === ml && feltFoelsomt(sk, navnFor(sk, rolleFor(sk) || 'textbox'))) return true;
    }
    return false;
  };
  // The address of a link, without its query and fragment. Only a web address has an origin: for a mailto: or tel: link URL.origin is the word «null», so those are
  // written with their scheme, and any other scheme (javascript:, data:, blob:, an app's own) gets no address. The link itself keeps its name and selector.
  const afHref = (h) => {
    try {
      const u = new URL(h, document.baseURI || location.href);
      if (/^https?:$/.test(u.protocol)) return u.origin + u.pathname;
      return /^(mailto|tel|sms):$/.test(u.protocol) && u.pathname ? u.protocol + u.pathname : null;
    } catch { return null; }
  };

  const elementer = [];
  let total = 0, utilgaengelige = 0;
  // Row 9.5b: an element whose OWN text (its text nodes, not its children's) is a key is on the map with role «secret», so the agent can have its selector without
  // reading the page: get_page_content and screenshots show the key, the map never does. An element that can be acted on (a button, a link) and shows a key keeps its
  // role and is sensitive. A field is not looked at here: its value is (below). The text must be ONE word (see noegleOrd): a sentence that mentions a key is a sentence.
  const egenTekstAf = (el) => { let ud = ''; for (const c of el.childNodes || []) { if (c.nodeType === 3) { ud += ' ' + String(c.nodeValue || '').slice(0, 600); if (ud.length > 600) break; } } return ud.trim(); };
  const noegleEnkelt = (t) => !!t && !/\s/.test(t) && (erNoegle(t) || (t.length >= 12 && NOEGLE_ORD.test(t) && ordNoegle(t)));   // an address or a path is a key only by a part of its path
  // The name of such an element comes from its own labels or attributes.
  // Never from its own text, and never a text with 8 characters of the key in it.
  const udenEl = (rod0, skip) => {
    let ud = '';
    const gaa = (n, dybde) => {
      if (ud.length > 400 || dybde > 30) return;
      for (const c of n.childNodes || []) {
        if (c === skip) continue;
        if (c.nodeType === 3) ud += (c.nodeValue || '') + ' ';
        else if (c.nodeType === 1 && !erFelt(c)) gaa(c, dybde + 1);
      }
    };
    gaa(rod0, 0);
    return ud;
  };
  const omgivelsesNavn = (el, nk) => {
    const ok = (t) => { const s = tekst(t, 80); return s && !baererNoegle(s, nk) ? s : ''; };
    let n = ok((att(el, 'aria-labelledby') || '').split(/\s+/).filter(Boolean).map((i) => udenFelter(document.getElementById(i))).join(' '));
    if (n) return n;
    n = ok(att(el, 'aria-label'));
    if (n) return n;
    if (el.id) { try { for (const l of document.querySelectorAll('label')) if (att(l, 'for') === el.id) { n = ok(udenFelter(l)); if (n) return n; } } catch { /* keep */ } }
    for (let p = el.parentNode, i = 0; p && p.nodeType === 1 && i < 6; p = p.parentNode, i++) {
      if (navnPaa(p) === 'label') { n = ok(udenEl(p, el)); if (n) return n; break; }
    }
    n = ok(att(el, 'title'));
    if (n) return n;
    return ok(att(el, 'name') || el.id);
  };

  // First every element is looked at for the key it shows (round 2, F1): the keys of the page are known before any element is named, so a copy of a key in another
  // element's name (in groups, «9f86 d081 …») is found too. A button around <code>key</code> shows a key too.
  const roller = new Array(alle.length), egner = new Array(alle.length);
  for (let i = 0; i < alle.length; i++) {
    const el = alle[i];
    const rolle = rolleFor(el);
    let egen = '';
    if (!rolle || !FELT_ROLLER.has(rolle)) {
      const eg = egenTekstAf(el);
      if (noegleEnkelt(eg)) egen = eg;
      else if (rolle) { const hele = String(el.textContent ?? '').slice(0, 600).trim(); if (noegleEnkelt(hele)) egen = hele; }   // a button around <code>key</code>
    }
    roller[i] = rolle; egner[i] = egen;
    if (egen) kendNoegle(egen);
  }
  let handlebare = 0, hemmelige = 0;
  const SECRET_MAKS = 20;   // round 2 (F2): an element that shows a key and has no role of its own (a cell, a code) has a small limit of its own, so a table of ids never pushes the buttons off the map
  for (let i = 0; i < alle.length; i++) {
    const el = alle[i];
    let rolle = roller[i];
    const egen = egner[i];
    if (!rolle) { if (!egen) continue; rolle = 'secret'; }
    const tag = navnPaa(el), type = tag === 'input' ? typeAf(el) : null;
    let mal = el, skjult = false;
    if (!synlig(el)) {
      // a custom checkbox: the box itself is hidden and its label is what is pressed
      const lab = (rolle === 'checkbox' || rolle === 'radio') && el.labels && el.labels[0] && synlig(el.labels[0]) ? el.labels[0] : null;
      if (lab) mal = lab;
      else if (rolle === 'file-input') skjult = true;   // browser_upload_file works on a file field that is not shown
      else continue;
    }
    total += 1;
    if (rolle === 'secret' ? hemmelige >= SECRET_MAKS : handlebare >= maks) continue;
    if (rolle === 'secret') hemmelige += 1; else handlebare += 1;
    const navn = rolle === 'secret' ? omgivelsesNavn(el, egen) : navnFor(el, rolle);
    forbudtNoegle = egen;
    const post = { role: rolle, name: navn, selector: vaelgerFor(mal) };
    forbudtNoegle = '';
    if (egen) post.sensitive = true;   // it shows a key: its text is never read into the answer
    if (post.selector === null) utilgaengelige += 1;
    if (skjult) post.hidden = true;
    else if (daekket(mal)) post.covered = true;
    if (tag === 'input' && type !== 'text' && type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'submit' && type !== 'reset' && type !== 'file' && type !== 'search') post.type = type;
    if (el.disabled === true || att(el, 'aria-disabled') === 'true') post.disabled = true;
    if (el.readOnly === true || att(el, 'aria-readonly') === 'true') post.readonly = true;
    if (rolle === 'checkbox' || rolle === 'radio' || rolle === 'switch' || rolle === 'menuitemcheckbox' || rolle === 'menuitemradio') {
      const ac = att(el, 'aria-checked');
      post.checked = ac === 'mixed' ? 'mixed' : ac != null ? ac === 'true' : el.checked === true;
    }
    const ae = att(el, 'aria-expanded');
    if (ae === 'true' || ae === 'false') post.expanded = ae === 'true';
    else if (tag === 'summary' && el.parentNode && el.parentNode.open !== undefined) post.expanded = el.parentNode.open === true;
    const asel = att(el, 'aria-selected');
    if (asel === 'true' || asel === 'false') post.selected = asel === 'true';
    const ap = att(el, 'aria-pressed');
    if (ap === 'true' || ap === 'false' || ap === 'mixed') post.pressed = ap === 'mixed' ? 'mixed' : ap === 'true';
    if (rolle === 'link') { const raa = att(el, 'href'), h = afHref(raa); if (h && !erNoegle(raa) && !harNoegle(h) && !baererNoegle(h, egen)) post.href = h; }   // an address with a key in it, or a part of its path that has the shape of one, is not handed out (N1, round 2 F1)
    const holderVaerdi = tag === 'select' || tag === 'textarea' || (tag === 'input' && !['password', 'hidden', 'file', 'checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'color'].includes(type))
      || (rolle === 'textbox' && tag !== 'input' && tag !== 'textarea');
    if (holderVaerdi) {
      if (feltFoelsomt(el, navn) || ligeKasse(el)) post.sensitive = true;   // nothing of it is read
      else {
        let v = '';
        try {
          if (tag === 'select') v = Array.from(el.selectedOptions || []).map((o) => o.text).join(', ');
          else if (tag === 'input' || tag === 'textarea') v = el.value;
          else v = typeof el.innerText === 'string' ? el.innerText : el.textContent;
        } catch { v = ''; }
        if (harNoegle(v) || (String(v).slice(0, 2000).match(ORD_RE) || []).some(foelsomTildeling)) post.sensitive = true;   // a word of the value has the shape of a key (9.5b: also one with no known prefix, also in a sentence or a code): it is not handed out whatever the field is called
        else {
          // The network reader reads line by line (a YAML or .env editor), and tekst() joins the lines: a text with line breaks goes on, whole up to 2000 characters, for the
          // second look in the service worker (snapshotEfterpas), which removes it again. It is never part of the answer (round 4, P1).
          const raa = /[\r\n]/.test(v) ? String(v).slice(0, 2000) : null;
          v = tekst(v, 100);
          if (v) { post.value = v; if (raa) post.raa = raa; }
        }
      }
    } else if (type === 'password') post.sensitive = true;
    // A name that is a key itself, or that carries the text of the field it names, is not handed out: the name attribute or the id stands in (or nothing).
    const egenTekst = egen || (post.sensitive === true ? tekst(el.textContent, 300, true) : '');   // the text of a sensitive field in the page (a textarea's own text), or the key an element shows: its name must not carry it
    const uden = (t) => String(t).replace(/\u2026$/, '');   // a text cut by tekst() ends with the ellipsis
    const baerer = (t) => !!t && (erNoegle(t) || noegleNavn(t) || baererNoegle(t, egen) || (uden(egenTekst).length >= 3 && (uden(t).includes(uden(egenTekst)) || (uden(t).length >= 8 && uden(egenTekst).includes(uden(t))))));
    if (baerer(post.name)) { const reserve = tekst(att(el, 'name') || el.id, 80); post.name = baerer(reserve) ? '' : reserve; }
    elementer.push(post);
  }
  return { elementer, total, afkortet: total > elementer.length, utilgaengelige, skaaret };
}

// kald (#106): kaldets egen tilstand fra onMessage - de omrids, kaldet har tegnet. Uden (proever, der kalder dispatch direkte) tegnes intet.
async function dispatch(port, method, params, modtaget = Date.now(), vagt = null, kald = null) {
  if (erInput(method)) noterInput(port);   // 1.35 (#89): foer kaldet koerer - en fane, det aabner, er «ny» for get_new_tab
  // 1.37 (row 2.5b): a tab that browser_fill_secret was called on is locked for reading while it shows that document (design section 4).
  const laast = hemmeligTilstandLaest && !laeseLaase.size ? null : await laeseLaasSvar(port, method, params);   // no lock, no extra step
  if (laast) return laast;
  const siteLaast = await hemmeligSiteSvar(port, method, params, false);
  if (siteLaast) return siteLaast;
  // #159: a tool that talks to the page cannot be answered while a known dialog holds it. After the secret lock: a locked tab never gets the message.
  const boksSvar = aabenBoksSvar(port, method);
  if (boksSvar) return hemmeligSkjulSide(port, boksSvar);
  // The tools that act answer without the page's text on a locked tab. The lock is measured BEFORE the call as well as after it (round 3, R2): a page
  // that moves on while fill reads the field back is another document by the time of the second look. A lock that cannot be read counts as locked.
  let laastFoer = false;
  if (HEMMELIG_RENSEDE_METODER.has(method)) {
    if (!hemmeligTilstandLaest) await hemmeligLaesLager();
    laastFoer = hemmeligTilstandLaest && !laeseLaase.size ? false : await hemmeligLaast(laeseMaal(port, method, params));
  }
  // The reading tools are looked at after the call as well (round 4, F1): the tab they read is measured before it runs, and so is the id of its top
  // document when the tab has lock entries (round 5, F1-rest: the locked document may have come and gone again while the call ran).
  const maal = laeseLaasGaelder(method, params) ? laeseMaal(port, method, params) : null;
  const dokFoer = maal != null && method !== 'recording' ? await laasDokumentId(maal) : null;
  const svar = await dispatchMetode(port, method, params, modtaget, vagt, kald).catch((e) => {
    if (e && fejlsideRaad(e.message) !== e.message) throw new Error(fejlsideRaad(e.message));
    throw e;
  });
  if (svar && typeof svar.error === 'string') svar.error = fejlsideRaad(svar.error);
  if (HEMMELIG_RENSEDE_METODER.has(method)) return await hemmeligSkjulSide(port, await hemmeligRens(port, method, params, svar, laastFoer));
  return await hemmeligSiteSvar(port, method, params, true) ?? await hemmeligSkjulSide(port, await laeseLaasEfter(port, method, params, svar, maal, dokFoer));
}

// #159 (finding 2): the tools that talk to the page of the session's active tab. Not here: the tools that must work under a dialog
// (handle_dialog, list_tabs, close_tab, switch_tab), those that never ask the page (cookies, fetch, network, frames) and those that
// answer from the box themselves (navigate, emulate, pdf, download, recording).
const SIDE_METODER = new Set(['get_page_content', 'snapshot', 'extract_list', 'screenshot', 'click', 'fill', 'set_date', 'dismiss_overlays',
  'set_combobox', 'drop_file', 'wait', 'press_key', 'scroll', 'double_click', 'right_click', 'click_xy', 'hover', 'select_option',
  'get_local_storage', 'set_local_storage', 'console_logs', 'ask_user', 'select_frame', 'solve_captcha', 'upload_file', 'fill_secret',
  'secret_to_keychain', 'execute_script']);
function aabenBoksSvar(port, method) {
  if (!SIDE_METODER.has(method)) return null;
  const tabId = sessions.get(port)?.activeTabId;
  // Only a box that STANDS: after dialog-unconfirmed the advice is to look at the tab (browser_screenshot, browser_ask_user), so they must get through.
  const boks = tabId != null ? staaendeBoks(tabId) : null;
  if (!boks) return null;
  return { ok: false, error: 'dialog-open', sent: false, tab_id: tabId, ...dialogFelter(boks),
    note: 'A JavaScript dialog is open on this tab, so this call was not run (nothing was sent): a page behind a dialog cannot answer. ' +
      DIALOG_AABEN_RAAD + ' Then call again.' };
}

// The methods themselves (one `case` per tool of the server; the sweep test of «Godkend login» reads this list).
async function dispatchMetode(port, method, params, modtaget, vagt, kald) {
  switch (method) {
    case 'navigate': {
      // Review 30/11: et script paa udvidelsens EGEN side koerer med adgang til dens lager og kunne fjerne «Stop all agents».
      // 1.34 (#188, F3): kun en ABSOLUT adresse. Teksttjekket herfra (begynder adressen med chrome-extension://<id>) slap en
      // relativ adresse igennem: `popup.html` loeses af tabs-API'et op til udvidelsens egen side, og `chrome-extension:/<id>/...`
      // (én skraastreg) begynder ikke med de to skraastreger. Nu afgoer adressens protokol, ikke dens tekst.
      {
        let adresse = null;
        try { adresse = new URL(String(params.url)); } catch { /* ingen basis: en relativ adresse kaster */ }
        if (!adresse) {
          return { ok: false, error: 'relative-url', sent: false, requested_url: String(params.url),
            note: 'browser_navigate takes an absolute address with a scheme, for example https://example.com/page. A relative ' +
              'address such as popup.html would be resolved against the extension itself. Nothing was sent.' };
        }
        if (egenSideAdresse(adresse.href)) {
          return { ok: false, error: 'own-extension-page', sent: false, requested_url: String(params.url), note: EGEN_SIDE_NOTE };
        }
      }
      const session = getSession(port);
      // R73 (Astra, maalt i model): med new_tab og eget_vindue oprettede getSessionTab() stadig en tom about:blank, foer vinduet
      // blev aabnet med adressen - to faner i sessionen. Et eget vindue bruger ikke sessionens fane, saa der hentes ingen.
      const egetVindue = !!(params.new_tab && params.eget_vindue);
      // R110/R111: loftet starter HER, foer sessionsopslaget. Opslaget afventes til ende: det kan ikke afbrydes uden at
      // efterlade arbejde, der kan sende adressen (en fane oprettes med den) eller aendre sessionen bagefter (R111 Astra 1-2,
      // Opus N1). Haenger det helt, er serverens egen frist paa 30 s graensen. Succes svares aldrig efter loftet.
      const navSlut = Date.now() + NAV_FRISTER.loft;
      let tab = null;
      if (!egetVindue) {
        try {
          tab = await getSessionTab(port, false, params.url);
        } catch (e) {
          // R113: et struktureret svar - intet er sendt, og agenten skal vide, at sessionen skiftede.
          if (e && e.sessionSkiftet) {
            return { ok: false, error: 'session-changed', sent: false, requested_url: String(params.url), detail: e.message,
              note: NAV_NOTER['session-changed'] };
          }
          if (!(e && e.ingenAktiv)) throw e;
          // 1.33 (privat rapport 3.2): uden en aktiv fane vaelges der ikke en anden. new_tab beholder alle sessionens sider og
          // aabner bare en ny - den gaar videre med tab = null.
          if (!params.new_tab) {
            return { ok: false, error: 'no-active-tab', sent: false, requested_url: String(params.url), detail: e.message,
              note: NAV_NOTER['no-active-tab'] };
          }
        }
      }
      // R111 (b): brugte opslaget fristen, og er intet sendt endnu, svares der nu - med en kendt boks, hvis der er en.
      if (tab && !tab.oprettetMedUrl && Date.now() >= navSlut - navForbehold()) {
        const kendt = !params.new_tab && dialogFaner.get(tab.id)?.boks;
        if (kendt) {
          return { ok: false, error: 'dialog-open', sent: false, tab_id: tab.id, requested_url: String(params.url),
            ...dialogFelter(kendt), pending_url: dialogFaner.get(tab.id)?.pendingUrl ?? null, note: NAV_NOTER['dialog-open'] };
        }
        return { ok: false, error: 'tab-not-responding', sent: false, requested_url: String(params.url),
          detail: 'Chrome did not report the session\'s tabs within the time limit', note: NAV_NOTER['session-langsom'] };
      }
      // R73 (Astra, maalt i model): en ny fane, hvis adresse var faerdigindlaest, mens fanen blev lagt i sessionens gruppe, naaede
      // sin eneste 'complete' foer lytteren herunder fandtes, og navigate ventede de fulde 15 sekunder. For en fane uden en
      // tidligere side (ny eller pladsholder) proeves tilstanden derfor ogsaa, saa snart lytteren er sat.
      let nyFane = !!(tab && tab.oprettetMedUrl);

      // Always reuse the active tab — navigate in place, don't create new tabs
      // Only create new tab if explicitly requested via new_tab param
      if (tab && tab.oprettetMedUrl) {
        // Sessionen havde ingen fane: getSessionTab() oprettede den med adressen, saa der er intet at skifte.
      } else if (params.new_tab) {
        // EKSPERIMENT 19/9 (vindues-hypotesen, 1.30). Hele vores fejlklasse kommer af at
        // Chrome ikke leverer Input.* til en fane der ikke er den viste i sit vindue - og
        // maalingen 19/9 viste at det er en klasse konkurrenterne IKKE har, fordi de koerer
        // deres egen browser. Faar en session sit EGET vindue, er dens fane altid den viste
        // dér, uden at stjaele brugerens fokus. Saa ville klassen forsvinde.
        //
        // Det kunne ikke maales foer: vores egen kode fokuserer vinduet naar den aktiverer
        // fanen, saa tilstanden "synlig i sit eget vindue, men ikke fokuseret" kunne ikke
        // opnaas. `chrome.windows.create({ focused: false })` er praecis den tilstand.
        // ⚠️ Tilvalg, ikke standard: om Chrome leverer input dér er PRAECIS det ubesvarede
        // spoergsmaal. Ingen adfaerd aendrer sig for nogen der ikke beder om det.
        if (params.eget_vindue) {
          // ⚠️ RETTET 9/10 (R57, Opus maalte i Chrome): fanen blev flyttet tilbage i sessionens gruppe i det FOERSTE
          // vindue (addTabToSession -> chrome.tabs.group), og navigate-svaret meldte alligevel det nye vindues id. 19/9-
          // og 21/9-maalingerne laeste netop det svar, saa tilstand B var sandsynligvis en baggrundsfane. Om et ufokuseret
          // vindue faar input i desktop-Chrome er derfor UMAALT. Den oprindelige konklusion herunder staar som historik.
          // ⛔ MAALT 19/9 og FALSIFICERET: et eget vindue UDEN fokus leverer nul taster,
          // praecis som en baggrundsfane. Det er ikke fanens synlighed i sit vindue der
          // afgoer det - det er om VINDUET har operativsystemets fokus.
          // (test/aerlighed/RESULTAT-vindueshypotesen-2026-09-19.md)
          //
          // Men det gav funktionen et bedre formaal end det den blev bygget til. Paa en
          // maskine med flere skaerme kan vinduet placeres paa en skaerm mennesket ikke
          // kigger paa OG faa fokus dér: saa leverer Chrome input, uden at noget daekker
          // det brugeren arbejder i. Det er forskellen paa "kan ikke koere uden at tage
          // skaermen" og "koerer et andet sted".
          const spec = { url: params.url, focused: !!params.fokuser };
          // ⛔ 26/9 (fuld review, maalt): en position som tekst ("-1920") blev tavst udeladt, og
          // vinduet aabnede MED fokus paa Chromes standardplads - brugerens skaerm. Tal som tekst
          // laeses nu som tal; et felt der slet ikke er et tal, afviser vinduet i stedet for at
          // lade Chrome vaelge pladsen.
          for (const [ind, ud] of [['vindue_x', 'left'], ['vindue_y', 'top'],
                                   ['vindue_bredde', 'width'], ['vindue_hoejde', 'height']]) {
            const raa = params[ind];
            if (raa == null) continue;
            const tal = typeof raa === 'string' && raa.trim() !== '' ? Number(raa) : raa;
            if (!Number.isFinite(tal)) {
              return { ok: false, error: `eget_vindue: ${ind} must be a number, got ${JSON.stringify(raa)}. `
                + 'No window was opened - without a position Chrome picks the spot, usually in front of the user.' };
            }
            spec[ud] = Math.round(tal);
          }
          const vindue = await chrome.windows.create(spec);
          tab = vindue.tabs && vindue.tabs[0];
          if (!tab) return { ok: false, error: 'eget_vindue: Chrome created a window with no tab' };
          // 1.37 (row 8.1, round 2b): the session made this window itself. The tab guard reads (and may close) a session tab that sits in it,
          // although the tab is in no group (see the R57 note above and faneErSessionens). Kept with the other session data (persisted below).
          getSession(port).egneVinduer.add(vindue.id);
          await addTabToSession(port, tab.id, { gruppe: false });
          skiftAktiv(getSession(port), tab.id);
          persistSessions();

          // ⛔ MAALT 21/9 mod rigtig Chrome: her stod `placeret: { left: spec.left }` og
          // `fokuseret: !!params.fokuser` - altsaa det der blev BEDT om, ikke det der skete.
          // Vaerktoejet svarede fokuseret:true, og Chrome havde ikke givet vinduet fokus.
          //
          // Det er praecis den fejlklasse /learn/tools-that-lie handler om - «rapporterede de
          // tal den blev SPURGT om» - og den ramte den ene funktion der findes for at holde
          // koersler vaek fra menneskets skaerm. En koersel kunne tro den laa et andet sted.
          //
          // Vinduet laeses nu tilbage fra Chrome, og svaret siger om det landede som bedt.
          // R57 (Opus): svaret meldte vinduets id fra create(), ogsaa da fanen var flyttet til et andet vindue, og 19/9- og
          // 21/9-maalingerne laeste netop det felt. Fanens faktiske vindue laeses nu tilbage.
          const fane = await chrome.tabs.get(tab.id).catch(() => null);
          const iEgetVindue = fane?.windowId === vindue.id;
          // R61 (Astra): fokus, position og note skal komme fra det vindue fanen ER i - ikke fra det nye, hvis den er flyttet.
          let faktisk = iEgetVindue || fane?.windowId == null ? vindue : null;
          try { faktisk = await chrome.windows.get(fane?.windowId ?? vindue.id); } catch (e) { /* beholder create-svaret */ }
          const bedtOm = { left: spec.left ?? null, top: spec.top ?? null };
          const landede = {
            left: Number.isFinite(faktisk?.left) ? faktisk.left : null,
            top: Number.isFinite(faktisk?.top) ? faktisk.top : null,
          };
          const somBedt = (bedtOm.left == null || bedtOm.left === landede.left)
            && (bedtOm.top == null || bedtOm.top === landede.top);
          return { ok: true, url: params.url, tabId: tab.id, windowId: fane?.windowId ?? null,
            eget_vindue: iEgetVindue,
            // Chromes eget svar, ikke parameteret vi sendte.
            fokuseret: !!faktisk?.focused,
            placeret: bedtOm.left != null || bedtOm.top != null ? landede : null,
            placeret_som_bedt: bedtOm.left != null || bedtOm.top != null ? somBedt : null,
            bedt_om: bedtOm.left != null || bedtOm.top != null ? bedtOm : null,
            // ⛔ Advar ogsaa naar KUN fokus blev naegtet. Foer stod der intet i det tilfaelde -
            // kun den ene boolean, modsagt af prosaen ved siden af. Fundet af et modstander-review.
            advarsel: !iEgetVindue
              ? `The tab is not in its own window: Chrome put it in window ${fane?.windowId ?? 'unknown'}. `
                + 'Treat it as an ordinary session tab.'
              : (params.fokuser && !faktisk?.focused)
              ? 'Focus was refused by Chrome. Input tools may not reach this window - read landed in their '
                + 'answers, and do not assume this run is off the user\'s screen.'
              : ((bedtOm.left != null || bedtOm.top != null) && !somBedt
                ? `The window was asked for ${JSON.stringify(bedtOm)} but Chrome put it at `
                  + `${JSON.stringify(landede)}. Do not assume the run is off the user's screen.`
                : (params.fokuser && bedtOm.left == null && bedtOm.top == null
                  ? 'Focus with no position: Chrome chose where the window went, usually in front of '
                    + 'the user, and it now has their keyboard focus.'
                  : undefined)),
            // ⛔ Ogsaa prosaen skal komme fra maalingen. Foerste rettelse gjorde `fokuseret`
            // aerlig, men lod `note` staa paa `params.fokuser` - saa svaret sagde
            // «fokuseret: false» og «The window has focus» i SAMME nyttelast.
            note: faktisk?.focused
              ? 'The window has focus, so Chrome delivers input to it. Focus is exclusive: while this window ' +
                'has it, whatever the person types goes here - even on another display. Use it only on a ' +
                'machine nobody is typing on.'
              : (params.fokuser
                ? 'You asked for focus and Chrome did not give it. Whether Chrome delivers mouse and keyboard input '
                  + 'to a window without focus is unmeasured in desktop Chrome; read landed in each input tool\'s answer.'
                : 'The window has no focus. Whether Chrome delivers mouse and keyboard input to it is unmeasured in '
                  + 'desktop Chrome; read landed in each input tool\'s answer. Pass fokuser:true, and place it with vindue_x.'),
          };
        }
        // getSessionTab() above hands a fresh session its empty about:blank placeholder.
        // new_tab means "keep the current page"; an empty placeholder is not a page anyone
        // keeps. Measured 2026-10-04: navigate(new_tab) as a session's first call left that
        // about:blank in the group for the session's whole life. Use it instead.
        const isPlaceholder = tab && (tab.url === 'about:blank' ||
          (tab.url === '' && tab.pendingUrl === 'about:blank'));
        nyFane = true;
        if (isPlaceholder) {
          await chrome.tabs.update(tab.id, { url: params.url });
        } else {
          tab = await chrome.tabs.create({ url: params.url, active: false });
          await addTabToSession(port, tab.id);
        }
      } else {
        // #69 (1.30.3): en eksisterende fane gaar gennem dialog-koordinatoren - ejerskab, Page.enable-port, svar paa
        // «Leave site?» og dom fra Chromes Closed. R75/R76's regler for en 'complete' bor nu i navigerSomEjer.
        return await navigerIFanen(port, session, tab, params, navSlut);
      }

      // Wait for load. A 'complete' can be the about:blank placeholder's OWN load
      // (getSessionTab() created it a moment ago), not the URL we asked for. Measured
      // 2026-10-05: taking it made a session's first navigate answer url "about:blank", and
      // checking the url in the event's tab snapshot was not enough against real Chrome. So
      // each 'complete' is confirmed against the tab as it is NOW.
      const awaitingRealUrl = !String(params.url).startsWith('about:');
      // R111 (a): en fane, getSessionTab() oprettede MED adressen, er sendt - den bevises inden for loftet, ellers er svaret
      // navigation-unconfirmed. Andre nye faner (new_tab) venter som foer.
      const somSendt = !!(tab && tab.oprettetMedUrl);
      let bevisFane = null;   // fanen, som beviset saa den - successvaret bygger paa den, ikke paa et nyt opslag (R112)
      const loadedNow = async () => {
        const now = await chrome.tabs.get(tab.id).catch(() => null);
        // En about:-adresse: der er intet at vente paa (R74) - men fanen skal findes, og dens tilstand bruges i svaret.
        if (!awaitingRealUrl) { if (now) bevisFane = now; return somSendt ? !!now : true; }
        if (!now) return !somSendt;   // tab gone - nothing left to wait for (but nothing proven either)
        const nuUrl = String(now.url || '');
        if (now.status !== 'complete' || nuUrl.startsWith('about:blank')) return false;
        // R112 (maalt i Chrome 15/10): en adresse, der svarer 204, efterlader den oprettede fane TOM ('') og 'complete' - det
        // er intet bevis. (En download lukker fanen i headless Chrome.) En omdirigering er: i den oprettede fane ses intet
        // 'loading', foer lytteren sidder, saa fanen bevises af, at den staar 'complete' paa en rigtig adresse.
        if (somSendt && nuUrl === '') return false;
        bevisFane = now;
        return true;
      };
      const bevist = await new Promise(resolve => {
        let done = false;
        const finish = (ok) => {
          if (done) return;
          done = true;
          chrome.tabs.onUpdated.removeListener(listener);
          clearTimeout(timer);
          resolve(ok);
        };
        // (R76's regel for en eksisterende fane bor nu i navigerSomEjer; her er fanen ny eller en pladsholder.)
        const listener = (tabId, info) => {
          if (tabId !== tab.id) return;
          if (info.status !== 'complete') return;
          loadedNow().then((ok) => { if (ok) finish(true); });
        };
        chrome.tabs.onUpdated.addListener(listener);
        const timer = setTimeout(() => finish(false), somSendt ? Math.max(0, navSlut - navForbehold() - Date.now()) : 15000);
        // R74 (Astra, maalt i model): ogsaa en about:-adresse (der er intet at vente paa) proeves straks; foer ventede den paa
        // en 'complete', der kunne vaere kommet, foer lytteren fandtes.
        if (nyFane) loadedNow().then((ok) => { if (ok) finish(true); });
      });

      // Set as active tab for this session
      skiftAktiv(session, tab.id);
      persistSessions();
      // R112 (Astra 1, Opus N-a): et EKSPLICIT tjek af fristen foer succes - et bevis, der vandt over en udloebet timer (fordi
      // sessionsarbejdet brugte fristen), er stadig efter loftet.
      if (somSendt && (!bevist || Date.now() >= navSlut - navForbehold())) {
        const nu = await venteMedFrist(chrome.tabs.get(tab.id).catch(() => null), Math.max(0, navSlut - Date.now()));
        // R112 (Opus OP3): ingen dialogtilstand for en fane, der allerede er lukket.
        if (nu !== null) dialogFane(tab.id).pendingUrl = String(params.url);
        return { ok: false, error: 'navigation-unconfirmed', sent: true, may_complete_later: true, tab_id: tab.id,
          requested_url: String(params.url), pending_url: String(params.url),
          url: nu && nu !== FRIST_UDLOEB ? nu.url ?? null : null, note: NAV_NOTER['navigation-unconfirmed'] };
      }
      const updated = somSendt ? bevisFane : await chrome.tabs.get(tab.id);
      const fejlet = await ikkeIndlaest(tab.id, String(params.url), updated?.url, Math.max(0, navSlut - Date.now()) || NAV_FRISTER.port);
      if (fejlet) return fejlet;

      // Check for CAPTCHA after navigation (for a tab created with the address: inside the limit, like the current tab)
      const captcha = somSendt ? await venteMedFrist(captchaEfterBevis(tab.id, updated), Math.max(0, navSlut - Date.now())) : await detectCaptcha(tab.id);
      const result = { ...(somSendt ? { ok: true } : {}), title: updated.title, url: updated.url, tab_id: tab.id, session: session.label };
      if (captcha === FRIST_UDLOEB) result.captcha_checked = false;
      if (captcha && captcha.found) {
        result.captcha_detected = captcha.types.join(', ');
        result.hint = `CAPTCHA detected: ${captcha.types.join(', ')}. Use browser_solve_captcha to handle it.`;
      } else if (captcha && captcha.invisible) result.captcha_invisible = captcha.invisible.join(', ');
      // 1.33 (privat rapport 5.9): en ny fane aabnes i baggrunden, og svaret sagde det ikke - som switch_tab siger synligheden.
      // (Hertil naar kun en ny fane: navigate i den aktive fane svarer fra navigerIFanen.)
      if (updated && updated.active === false) {
        result.active = false;
        result.active_note = 'The new tab opened in the background: it is not the active tab in its window. Call ' +
          'browser_switch_tab before key presses, hover, the mouse wheel or coordinate clicks; read landed in their answers.';
      }
      return result;
    }

    case 'get_page_content': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      const format = params.format || 'text';
      // MAALT 17/9 mod Stripe Dashboard: `format:'html'` svarede 1.042.782 tegn, og der var
      // ingen maade at bede om mindre. Vaerktoejet var dermed ubrugeligt praecis paa de store,
      // indloggede apps hvor det er mest vaerd. To ting mangler: en vej til en DEL af siden,
      // og en oevre graense der SIGER at den skar. En tavs afkortning er samme fejlklasse som
      // resten af denne udgivelse: et svar der ser helt ud uden at vaere det.
      const vaelger = params.selector || null;
      const maxTegn = Number(params.max_chars) > 0 ? Number(params.max_chars) : 30000;
      const scriptResult = await safeExecuteScript(tab.id, (fmt, sel) => {
        const rod = sel ? document.querySelector(sel) : null;
        if (sel && !rod) return { fundet: false };
        const n = rod || document.documentElement;
        return { fundet: true, tekst: fmt === 'html' ? n.outerHTML : (rod ? rod.innerText : document.body.innerText) };
      }, [format, vaelger]);

      let raa;
      if (!scriptResult.cspBlocked) {
        if (scriptResult.result && scriptResult.result.fundet === false) {
          return { ok: false, error: 'Element not found: ' + vaelger,
            note: 'Without a match the answer would be the whole page, and you would think you read what you asked for.' };
        }
        raa = scriptResult.result ? scriptResult.result.tekst : undefined;
      } else {
        const udtryk = vaelger
          ? `(() => { const el = document.querySelector(${JSON.stringify(vaelger)}); if (!el) return null; ` +
            `return ${format === 'html' ? 'el.outerHTML' : 'el.innerText'}; })()`
          : (format === 'html' ? 'document.documentElement.outerHTML' : 'document.body.innerText');
        raa = await debuggerEval(tab.id, udtryk);
        if (vaelger && raa == null) return { ok: false, error: 'Element not found: ' + vaelger, method: 'debugger' };
      }

      const metode = scriptResult.cspBlocked ? { method: 'debugger' } : {};
      const tekst = typeof raa === 'string' ? raa : String(raa ?? '');
      if (tekst.length > maxTegn) {
        return {
          content: tekst.slice(0, maxTegn), url: tab.url, title: tab.title, ...metode,
          truncated: true, total_chars: tekst.length, afkortet: true, tegn_i_alt: tekst.length,
          note: `The page is ${tekst.length} characters; here are the first ${maxTegn}. Fetch the part you need ` +
                'with `selector`, or raise `max_chars` if you really need all of it.',
        };
      }
      return { content: tekst, url: tab.url, title: tab.title, ...metode };
    }

    // 1.37 (row 2.5a): the map of the page. See snapshotSide. A locked tab never gets here (LAESELAAS_METODER, in dispatch).
    case 'snapshot': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      const rod = typeof params.selector === 'string' && params.selector ? params.selector : null;
      const [r] = await indsproejt({ target: { tabId: tab.id, frameIds: [0] }, world: 'ISOLATED', func: snapshotSide,
        args: [SNAPSHOT_STD, rod, NOEGLERI_FOELSOM.source, NOEGLERI_AUTOCOMPLETE.source, SNAPSHOT_FOELSOM_EKSTRA.source, SNAPSHOT_NOEGLEFORMER] });
      const x = r ? r.result : null;
      if (!x || typeof x !== 'object') return { ok: false, error: 'snapshot-failed', sent: false, note: 'The page gave no answer (it may have closed or moved on). Nothing was changed. Try again.' };
      if (x.fejl === 'invalid-selector') return { ok: false, error: 'invalid-selector', selector: rod, sent: false, note: 'selector must be a CSS selector (not a text selector). Nothing was read.' };
      if (x.fejl === 'not-found') return { ok: false, error: 'Element not found: ' + rod, sent: false, note: 'Without a match the map would cover the whole page, and you would think it was the part you asked for.' };
      x.utilgaengelige = (x.utilgaengelige || 0) + snapshotEfterpas(x.elementer);   // the second look (round 4, P1): what the network reader hides is not handed out
      const svar = { ok: true, url: tab.url, title: tab.title, tab_id: tab.id, count: x.elementer.length, total: x.total, elements: x.elementer };
      if (x.afkortet) { svar.truncated = true; svar.note = `Showing ${x.elementer.length} of ${x.total} elements. Pass selector to map one part of the page.`; }
      if (x.utilgaengelige) svar.no_selector = x.utilgaengelige;
      if (x.skaaret) svar.scan_cut = true;
      return svar;
    }

    // Read EVERY row of a virtualised list by scrolling its container until the set stops
    // growing. Outlook, Gmail and most mail/table UIs keep only ~7 rows in the DOM, so a
    // single get_page_content sees a sliver — this walks the whole list instead.
    case 'extract_list': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      const rowSel = params.selector;
      if (!rowSel) throw new Error('extract_list requires `selector` (the repeating row element)');
      const containerSel = params.container || null;
      const maxRows = Math.min(params.max_rows || 500, 5000);
      const stableNeeded = params.stable_rounds || 3;
      const waitMs = params.wait_ms || 350;

      // #11 (1.30.2 skive 9): listen blev rullet med scrollTop/scrollBy. Det udloeser `scroll`, aldrig `wheel`, saa et feed
      // der henter flere raekker paa hjulet (Threads, X) hentede intet, og reached_end blev sand ved bunden af det der
      // allerede var tegnet. Nu rulles der med rigtige hjul gennem debuggeren, naar fanen er den aktive i sit vindue - ogsaa
      // ved bunden, for det er dér et feed henter. I en baggrundsfane leverer Chrome ikke hjul (maalt 11/9), og et hjul der
      // falder paa fristen, lander senere som en ekstra rulning (maalt 19/9) - saa dér rulles der med script, og svaret siger det.
      const erAktiv = async () => { try { const f = await chrome.tabs.get(tab.id); return !!f && f.active === true; } catch { return false; } };
      const BAGGRUND = 'The tab is not the active one in its window, so the list was scrolled without wheel events (Chrome does ' +
        'not deliver them there). A feed that loads more rows on wheel may have stopped early, and reached_end then only means the ' +
        'bottom of what loaded without them: call browser_switch_tab and run again.';
      let hjul = await erAktiv();
      let note = hjul ? null : BAGGRUND;
      const metoder = new Set();

      // R62 (Opus, maalt i Chrome): en skjult side (en baggrundsfane) faar hverken scroll-events, IntersectionObserver-kald
      // eller animation frames. Script-rulningen flytter siden, men intet hentes eller tegnes - en virtualiseret liste gav 20
      // af 300 raekker med reached_end:true. Var siden skjult i en runde, kan enden ikke vaere naaet.
      const SKJULT = 'The page was hidden (a background tab or a minimized window), and a hidden page gets no scroll events, IntersectionObserver ' +
        'callbacks or animation frames. Lists that load or render rows while you scroll stop at what is already there, so ' +
        'reached_end is false. Call browser_switch_tab and run again. If its answer still says visibility: hidden, the ' +
        'window is covered or minimized and switching tabs cannot fix it: ask the user (browser_ask_user), and only then ' +
        'call browser_switch_tab with bring_to_front: true.';
      let varSkjult = false;
      const seen = new Set();
      let stable = 0, rounds = 0, atEnd = false, bundRunder = 0, stilleHjul = 0;
      let lastHeight = null, lastPos = null;
      const MAX_ROUNDS = 300; // backstop: a list that never stabilises must not spin forever

      let stoppetAfBruger = false;
      // Rows above where the list stood must be read too: rewind to the top first, and put the position back afterwards.
      let udgang = null, proevToppen = true, manglerOver = false, rulRunde = null;
      try {
      while (seen.size < maxRows && rounds < MAX_ROUNDS) {
        // Review 30/11: listen blev rullet i op til to minutter efter «Stop all agents». Maerket ses mellem runderne.
        if (pausetNu) { stoppetAfBruger = true; break; }
        rounds++;
        const r = await safeExecuteScript(tab.id, rulRunde = (rs, cs, keep, medScript, gaaTil) => {
          const rows = Array.from(document.querySelectorAll(rs));
          const texts = rows
            .map(el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim())
            .filter(t => t.length > 0);

          // Scroll the row's own scrollable ancestor - scrolling window does nothing when the
          // list lives in an inner overflow container (the normal case in webmail).
          let c = cs ? document.querySelector(cs) : null;
          if (!c && rows.length) {
            let p = rows[0].parentElement;
            while (p && p !== document.documentElement) {
              const s = getComputedStyle(p);
              if (/(auto|scroll)/.test(s.overflowY) && p.scrollHeight > p.clientHeight + 20) { c = p; break; }
              p = p.parentElement;
            }
          }
          // R62 (Astra, maalt i model): en kort liste i en fast boks, der endnu ikke flyder over, blev ikke fundet - saa gik
          // hjulet til vinduets midte, uden for listen, og feedet hentede aldrig. Anden runde: den naermeste boks med
          // overflow auto/scroll, der er lavere end vinduet.
          if (!c && rows.length) {
            let p = rows[0].parentElement;
            while (p && p !== document.documentElement) {
              const s = getComputedStyle(p);
              if (/(auto|scroll)/.test(s.overflowY) && p.clientHeight > 0 && p.clientHeight < window.innerHeight) { c = p; break; }
              p = p.parentElement;
            }
          }
          if (gaaTil) {
            const nu = c ? c.scrollTop : window.scrollY;
            const saet = (y) => { const m = c || window; if (m.scrollTo) m.scrollTo({ top: y, behavior: 'instant' }); else if (c) c.scrollTop = y; else window.scrollBy(0, y - window.scrollY); };
            // A chat that loads older rows at the top grows above the reader, so the number alone is another place: remember the first row in view.
            const tekst = (el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
            const kant = () => (c ? c.getBoundingClientRect().top : 0);
            if (gaaTil.tilbage) {
              const k = window.__bmcpListeRaekke;
              delete window.__bmcpListeRaekke;
              if (!!c !== gaaTil.iBoks) return {};
              saet(gaaTil.y);
              if (!k) return {};
              const ens = rows.filter((el) => tekst(el) === k.tekst);
              const raekke = k.el.isConnected && tekst(k.el) === k.tekst ? k.el : ens.length === 1 ? ens[0] : null;
              const skred = raekke ? raekke.getBoundingClientRect().top - kant() - k.top : 0;
              if (Math.abs(skred) > 1) saet((c ? c.scrollTop : window.scrollY) + skred);
              return {};
            }
            if (nu > 0 && rows.length) {
              const el = rows.find((r) => r.getBoundingClientRect && r.getBoundingClientRect().bottom > kant() + 1);
              window.__bmcpListeRaekke = el ? { el, tekst: tekst(el), top: el.getBoundingClientRect().top - kant() } : null;
              saet(0);
              return { flyttet: { y: nu, iBoks: !!c, tilbage: true } };
            }
          }
          const step = keep || (c ? c.clientHeight : window.innerHeight) * 0.85;
          const pos = c ? c.scrollTop : window.scrollY;
          const height = c ? c.scrollHeight : document.documentElement.scrollHeight;
          const atBottom = c
            ? c.scrollTop + c.clientHeight >= c.scrollHeight - 4
            : window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
          // Hjulet rammer det element der ligger under punktet, saa det sendes midt i det synlige stykke af listen.
          let point = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
          if (c) {
            const b = c.getBoundingClientRect();
            const x0 = Math.max(0, b.left), x1 = Math.min(window.innerWidth, b.right);
            const y0 = Math.max(0, b.top), y1 = Math.min(window.innerHeight, b.bottom);
            if (x1 > x0 && y1 > y0) point = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
          }
          if (medScript) { if (c) c.scrollTop = pos + step; else window.scrollBy(0, step); }
          return { texts, pos, height, atBottom, step, point, container: !!c, skjult: document.visibilityState === 'hidden' };
        }, [rowSel, containerSel, params.scroll_step || 0, !hjul, proevToppen ? {} : null]);
        proevToppen = false;

        if (r.cspBlocked) throw new Error('extract_list: this page blocks script injection — use screenshots instead');
        const data = r.result || { texts: [] };
        if (data.flyttet) { udgang = data.flyttet; rounds--; await new Promise(res => setTimeout(res, waitMs)); continue; }
        if (udgang && lastPos === null && data.pos > 4) manglerOver = true;
        if (data.skjult) varSkjult = true;
        metoder.add(hjul ? 'wheel' : 'script');
        const before = seen.size;
        for (const t of data.texts) seen.add(t);
        const nye = seen.size - before;
        const voksede = lastHeight !== null && data.height > lastHeight;
        // Flyttede sidste rundes hjul overhovedet listen? To stille runder uden for bunden: hjulet rammer ikke listen
        // (et overlay, et punkt uden for den), saa resten rulles med script.
        if (hjul && lastPos !== null && data.pos === lastPos && !data.atBottom) {
          if (++stilleHjul >= 2) {
            hjul = false;
            stable = 0;   // en ny rullemaade faar sine egne runder
            note = 'Wheel events did not move the list, so it was scrolled with a script instead. A feed that loads more ' +
              'rows on wheel may have stopped early.';
          }
        } else stilleHjul = 0;
        // MAALT i Chrome 9/10: en liste der beholder alle sine raekker i DOM, stoppede midt i det allerede hentede, fordi
        // rulningen gennem dem talte som «ingen nye raekker». En liste der flyttede sig, er paa vej mod bunden.
        const flyttede = lastPos !== null && data.pos !== lastPos;
        lastHeight = data.height;
        lastPos = data.pos;
        // En liste der vokser uden nye raekker endnu (en loader der foerst laegger pladsholdere ind), er stadig i gang.
        if (nye === 0 && !voksede && !flyttede) stable++; else stable = 0;
        // reached_end kun naar listen stod paa bunden, intet nyt kom og den ikke voksede - stable_rounds runder i traek.
        // R62 (Astra): runden hvor listen NAAEDE bunden, talte som en runde den stod paa bunden - med stable_rounds 1 sluttede
        // koerslen dér, foer et hjul ved bunden havde faaet feedet til at hente.
        if (data.atBottom && nye === 0 && !voksede && !flyttede) bundRunder++; else bundRunder = 0;
        if (bundRunder >= stableNeeded) { atEnd = true; break; }
        // Ingen nye raekker i stable_rounds runder uden for bunden: stop, men uden at kalde det enden. Staar listen paa
        // bunden, afgoer reglen ovenfor det, saa et feed der henter ved bunden faar sine runder.
        if (stable >= stableNeeded && bundRunder === 0) break;
        if (!data.texts.length && rounds > 2) break; // selector matches nothing — fail fast

        if (hjul && !(await erAktiv())) { hjul = false; stable = 0; note = BAGGRUND; }
        if (hjul) {
          try {
            await debuggerAttach(tab.id);
            const trin = Math.max(1, Math.ceil(Math.abs(data.step) / 300));
            for (let i = 0; i < trin; i++) {
              await cdpSend(tab.id, 'Input.dispatchMouseEvent', {
                type: 'mouseWheel', x: Math.round(data.point.x), y: Math.round(data.point.y), deltaX: 0, deltaY: data.step / trin,
              });
              if (i < trin - 1) await new Promise(res => setTimeout(res, 80));
            }
          } catch (e) {
            hjul = false;
            stable = 0;
            note = `A wheel event failed (${e?.message || e}), so the rest of the list was scrolled with a script. A feed that ` +
              'loads more rows on wheel may have stopped early.';
          }
        }
        await new Promise(res => setTimeout(res, waitMs));
      }
      } finally {
        if (udgang) await safeExecuteScript(tab.id, rulRunde, [rowSel, containerSel, 0, false, udgang]).catch(() => {});
      }

      // R62 (Opus): max_rows skar ikke raekkerne til - den sidste runde kunne laegge flere til.
      const raekker = [...seen].slice(0, maxRows);
      // MAALT i Chrome 9/10: en selektor der intet fandt, gav count 0 med reached_end:true - den tomme side «stod paa bunden».
      if (!seen.size) {
        return { rows: [], count: 0, rounds, reached_end: false, truncated: false,
          error: 'no-rows', note: `The selector ${rowSel} matched no rows with text on the page. Check the selector.` };
      }
      if (seen.size >= maxRows || rounds >= MAX_ROUNDS) {
        // Raising max_rows only helps when max_rows is what stopped the reading.
        note = [note, seen.size >= maxRows && maxRows < 5000 ? `Every call reads from the top again: for more rows, raise max_rows (${maxRows} now, at most 5000).`
          : `${seen.size >= maxRows ? 'One call returns at most 5000 rows' : `The reading stopped after ${MAX_ROUNDS} scroll rounds, and a higher max_rows does not change that`}. ` +
            'Every call reads from the top again, so filter or search the list on the page to reach the rest.'].filter(Boolean).join(' ');
      }
      return {
        rows: raekker,
        count: raekker.length,
        rounds,
        reached_end: atEnd && !varSkjult && !manglerOver,
        truncated: seen.size >= maxRows,
        scroll_method: metoder.size > 1 ? 'wheel, then script' : [...metoder][0] || (hjul ? 'wheel' : 'script'),
        ...(varSkjult ? { note: SKJULT } : manglerOver ? { note: 'The list could not be scrolled to its top, so rows above where it stood may be missing.' } : note ? { note } : {}),
        ...(stoppetAfBruger ? { reached_end: false, stopped_by_user: true,
          note: 'The user stopped all agents while the list was being read. These are the rows read until then; the list was not read to its end. Do not call again until the user resumes.' } : {}),
      };
    }

    case 'screenshot': {
      // EKSPERIMENT 21/8: fanen aktiveres IKKE laengere.
      //
      // getSessionTab(…, true) stjal ikke VINDUES-fokus (FIX-1), men den kaldte stadig
      // chrome.tabs.update({active:true}) — altsaa et fane-skift INDE i vinduet. Sidder
      // brugeren i det samme Chrome-vindue paa sin egen fane, bliver den revet vaek hver
      // eneste gang agenten tager et billede. Og billeder tages konstant.
      //
      // Aktiveringen er formentlig unoedvendig: CDP Page.captureScreenshot nedenfor
      // fotograferer en fane der ikke er forrest. Den okkluderede sidste-udvej loefter
      // stadig vinduet hvis CDP virkelig ikke kan producere en frame.
      const tab = await getSessionTab(port, false);
      if (tab.url.startsWith('chrome://') || tab.url.startsWith('about:')) {
        throw new Error(`Cannot screenshot ${tab.url.split(':')[0]}: pages — navigate to a real page first`);
      }
      // MAALT 10/9, anden runde (Astra, reproduceret): reserveloesningen captureVisibleTab
      // fotograferer den fane der er SYNLIG i vinduet, ikke agentens. Et tjek foer og et efter
      // kunne ikke udelukke at brugeren skiftede A->B->A imens - og saa blev brugerens side
      // leveret. To tidspunkter beviser ikke hvad der skete imellem. Reserveloesningen er derfor
      // fjernet: CDP optager netop `tab.id`, eller der er intet billede.
      // Samme runde: en frist paa optagelsen startede alligevel en ny runde (haev vinduet, optag
      // igen), og kaeden kom over serverens 30 s. En frist markeres nu, og saa proeves der ikke igen.
      // Sign-off 11/9 (Astra, R5 F8): hele kaeden har ét budget (skaermbilledeFrister). Fristen gaelder ogsaa mens
      // cdpSend gentager et kald efter en afkobling - det var den gentagelse der bar kaeden over 30 s.
      const { foersteMs, samletMs, haevMs = 0 } = skaermbilledeFrister();
      const budgetSlut = Date.now() + samletMs;
      // MAALT 11/9 af Astra (e2e runde 2), tre fejl i den haevede runde: reservationen blev trukket fra IGEN (reserven fik
      // 0 ms), `debuggerAttach` laa uden for fristloebet (en gentilslutning paa 12,5 s bar kaeden over 30 s), og haevningen
      // startede nye optagelser og smed de igangvaerende vaek - 1.29.0 fik netop svar fra dem der allerede loeb.
      const igangvaerende = [];   // alle optagelser der stadig kan svare, paa tvaers af runder
      const tryCapture = async ({ sidsteUdvej = false } = {}) => {
        const reserveret = sidsteUdvej ? 0 : haevMs;   // kun foerste runde holder tid fri til haevningen
        const denneRunde = [];
        const optag = (p) => {
          const kald = cdpSend(tab.id, 'Page.captureScreenshot', p);
          kald.catch(() => {});   // et svar efter budgettet er ligegyldigt
          igangvaerende.push(kald);
          denneRunde.push(kald);
          return kald;
        };
        const medFrist = async (loefte, ms) => {
          let ur;
          try {
            return await Promise.race([
              loefte,
              new Promise((_, afvis) => {
                const frist = Math.max(0, ms);
                ur = setTimeout(() => afvis(cdpFristFejl(`CDP did not respond within ${frist} ms: Page.captureScreenshot`)), frist);
              }),
            ]);
          } catch (e) {
            if (e && typeof e === 'object' && erCdpFrist(e)) e.ingenNyRunde = true;
            throw e;
          } finally {
            clearTimeout(ur);
          }
        };
        // Tilslutningen skal ogsaa ligge inde i budgettet: en gentilslutning kan tage lang tid paa et haevet vindue.
        await medFrist(debuggerAttach(tab.id), budgetSlut - reserveret - Date.now());
        const standard = optag({ format: 'png' });
        try {
          const shot = await medFrist(standard, Math.min(foersteMs, budgetSlut - reserveret - Date.now()));
          return { image: 'data:image/png;base64,' + shot.data };
        } catch (foersteFejl) {
          // fromSurface:false proeves ogsaa efter en frist: i 1.29.0 var det netop fristen der naaede hertil, og den
          // leverede billedet. Men efter en frist startes ingen runde mere, uanset hvordan reserven fejler.
          // MAALT 11/9 af Astra (efterproevning af f084d1b): standardoptagelsen lykkedes efter 11 s, reserven fejlede, og
          // fristen paa 10 s havde kasseret standardbilledet. Standardoptagelsen loeber derfor videre efter sin frist, og
          // den af de to der lykkes foerst inden for budgettet, vinder.
          optag({ format: 'png', fromSurface: false, captureBeyondViewport: false });
          try {
            // Den haevede runde er sidste udvej paa en tildaekket skaerm og skal have tid tilbage (haevMs) - ellers naar
            // 1.29.0's eneste virkende vej aldrig frem (Fable, e2e 11/9).
            // MAALT 12/9 af Astra: alle igangvaerende optagelser laa i den SAMME Promise.any, saa et gammelt billede fra
            // foer haevningen kunne svare foerst og vinde - selv om siden havde aendret sig imens. Rundens EGNE optagelser
            // afgoer nu svaret; de aeldre taeller stadig med, men kun hvis rundens egne ikke naar frem.
            let shot;
            let aeldreBillede = false;
            try {
              shot = await medFrist(Promise.any(denneRunde), budgetSlut - reserveret - Date.now());
            } catch (rundeFejl) {
              const aeldre = igangvaerende.filter((k) => !denneRunde.includes(k));
              if (!aeldre.length) throw rundeFejl;
              // Et aeldre billede der ALLEREDE er kommet, svarer i samme oejeblik - ogsaa naar budgettet er brugt op.
              shot = await medFrist(Promise.any(aeldre), budgetSlut - Date.now());
              aeldreBillede = true;   // kun den haevede runde har aeldre optagelser at falde tilbage paa
            }
            // R126 (Opus): reserven leverede det aeldre billede uden at sige det. Det kan vise siden, som den var foer
            // vinduet blev haevet - agenten skal vide det, foer den handler paa det.
            return { image: 'data:image/png;base64,' + shot.data,
              ...(aeldreBillede ? { stale: true, note: 'This picture was taken before the window was raised, because a new ' +
                'one did not arrive in time. The page may have changed since; take another screenshot if it matters.' } : {}) };
          } catch (andenFejl) {
            const fejl = andenFejl instanceof AggregateError ? andenFejl.errors[andenFejl.errors.length - 1] : andenFejl;
            if (foersteFejl?.ingenNyRunde && fejl && typeof fejl === 'object') fejl.ingenNyRunde = true;
            throw fejl;
          }
        }
      };

      const withViewport = async (shot) => {
        const viewport = await screenshotViewport(tab.id, shot?.image, budgetSlut - Date.now());
        return viewport ? { ...shot, viewport } : shot;
      };

      // Attempt 1 — focus-neutral. Handles the vast majority (background-but-visible window).
      try {
        return await withViewport(await tryCapture());
      } catch (firstErr) {
        // 10/9 (Astra, R2) stod her: en frist betyder at kompositoren ikke svarede, saa en ny runde fordobler kun
        // ventetiden. MAALT 11/9 af Fable: paa en TILDAEKKET skaerm haenger begge optagelser netop indtil vinduet haeves -
        // 1.29.0 leverede dér et billede efter 16,7 s, hvor HEAD gav op. Budgettet (haevMs) holder kaeden under serverens
        // 30 s, saa den sidste udvej maa proeves uanset om fejlen var en frist.
        // Er budgettet brugt, er der ikke tid til en runde med haevet vindue foer serverens 30 s. (haevMs ovenfor er netop
        // den tid der blev holdt fri til den her runde.)
        if (budgetSlut - Date.now() <= 0) throw firstErr;
        // 14/10 (Gustav: «den bliver ved med at tage min computer»): loeftningen nedenfor gav kun fokus tilbage til et
        // ANDET Chrome-vindue - sad han i VS Code, blev Chrome staaende foran ham. Den sker nu kun med bring_to_front: true.
        if (params.bring_to_front !== true) {
          // Kun den tavse optagelse, som et tildaekket vindue giver (frist eller «image readback failed»), er window-covered.
          // En anden fejl (fx CDP nede) meldes som den er - den ville en loeftning heller ikke hjaelpe paa.
          if (!(erCdpFrist(firstErr) || /image readback failed/i.test(String(firstErr?.message || '')))) throw firstErr;
          return {
            ok: false, error: 'window-covered', detail: String(firstErr?.message || firstErr),
            ...(Number.isInteger(tab.id) && typeof tab.url === 'string' && tab.url ? { tab_id: tab.id, url: tab.url } : {}),
            note: 'Chrome produced no picture, which usually means its window is covered by other windows or minimized. ' +
              'The screenshot was not taken, so as not to pull Chrome in front of the user. Read the page with ' +
              'browser_get_page_content instead. Only if the user agrees (ask with browser_ask_user), call again with ' +
              'bring_to_front: true: Chrome is then raised for the picture and stays in front.',
          };
        }
        // Both methods failed → the window is genuinely OCCLUDED (covered by other windows),
        // so Chrome\'s compositor produced no frames. LAST RESORT ONLY: raise the window to
        // de-occlude it, capture, then RESTORE the user\'s previously-focused window. This
        // focus-steal happens ONLY in the covered case, and only when the caller asked for it (bring_to_front).
        const prev = await chrome.windows.getLastFocused().catch(() => null);
        try {
          await chrome.windows.update(tab.windowId, { focused: true, state: 'normal' });
          await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
          await new Promise(r => setTimeout(r, 250)); // let it composite
          return await withViewport(await tryCapture({ sidsteUdvej: true }));   // resten af budgettet - der er ikke en runde mere efter denne
        } catch (secondErr) {
          throw new Error(
            `Screenshot failed after focus-neutral AND raised attempts. ` +
            `First: ${firstErr?.message || firstErr}. Raised: ${secondErr?.message || secondErr}. ` +
            `If both say "image readback failed" the GPU compositor is not producing frames — ` +
            `disable Chrome hardware acceleration (chrome://settings/system) as a last resort.`
          );
        } finally {
          // Give focus back to the user\'s previous Chrome window (best-effort; getLastFocused
          // only sees Chrome windows, so a non-Chrome IDE can't be re-focused programmatically).
          if (prev && prev.id != null && prev.id !== tab.windowId) {
            await chrome.windows.update(prev.id, { focused: true }).catch(() => {});
          }
        }
      }
    }

    case 'execute_script': {
      const start = modtaget;
      // v1.26: accept `script` as alias for `code` - the historic param-name mismatch caused
      // silent "unserializable"/undefined failures that read as "execute_script is broken".
      if (params.code == null && typeof params.script === 'string') params.code = params.script;
      if (typeof params.code !== 'string' || !params.code.trim()) {
        return { ok: false, error: 'Missing code. Pass a JavaScript EXPRESSION in `code` (e.g. an IIFE: (() => {...; return x;})()). `return ...` at top level is invalid - the handler wraps code in parentheses.' };
      }
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot execute scripts on chrome:// pages');
      await markerAgentKode(tab.id);   // 1.37: the agent's own code runs in this document from now on: browser_fill_secret refuses it
      // 1.31.0: kun gennem debuggeren, i hovedsidens standardkontekst (sidens egne globale variabler, som MAIN foer).
      // Til og med 1.30.3 stod her to forsoeg gennem chrome.scripting med strengkompilering (ISOLATED og MAIN) foer
      // debuggeren - se koerAgentKode for hvorfor de er vaek, og for beskyttelsen mod at koere koden to gange.
      return koerAgentKode(tab.id, params.code, {}, agentKodeSlut(start), vagt);
    }

    case 'click': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');

      // Wrap full click flow (incl. resolveElement) so debugger failures in EITHER
      // resolveElement (text-selectors use debuggerEval) OR debuggerClick trigger
      // the scripting-fallback. v1.21.2: previously only debuggerClick was wrapped,
      // leaving text-selector clicks unrecoverable when debugger was user-blocked.
      try {
        let el = await resolveElement(tab.id, params.selector);
        if (!el) return await ikkeFundet(tab.id, params.selector);
        // Elementet findes, men har ingen udstraekning — at klikke ville ramme (0,0),
        // altsaa et HELT andet element end det der blev bedt om. Sig det i stedet.
        if (el.hidden) {
          return {
            ok: false,
            error: 'Element found but not visible (0x0) - a click would hit the page corner: ' + params.selector,
            hidden: true,
            tag: el.tag,
          };
        }
        // R57: et andet element ligger over maalets midtpunkt (overlay, backdrop, en anden dialog) - musen ville ramme det.
        if (el.covered) return daekketSvar(params.selector, el);

        // #106 (P1): pausen lader siden flytte sig foer klikket (rulning, et banner, en animation). Uden fremhaevningen var klikket gaaet
        // til elementet, hvor det staar nu - saa maales det igen, naar fremhaevningen tog tid, og klikket gaar dertil; er det vaek, skjult
        // eller daekket nu, svares som uden pause. MAALT 10/12 i Chrome for Testing (flowproevens trin 2): siden rullet 40 px under pausen
        // gav «covered» af BODY og intet klik. (set_combobox skriver tekst uden maalvagt og afviser i stedet: S2.)
        if (await omridsVis(kald, tab.id, port, { rekt: el.rekt, klik: { x: el.x, y: el.y }, tilslut: true })) {   // #106 (N3: debuggerClick tilslutter lige efter)
          el = await resolveElement(tab.id, params.selector);
          if (!el) return await ikkeFundet(tab.id, params.selector);
          if (el.hidden) {
            return { ok: false, error: 'Element found but not visible (0x0) - a click would hit the page corner: ' + params.selector, hidden: true, tag: el.tag };
          }
          if (el.covered) return daekketSvar(params.selector, el);
        }
        // Primary path: debugger mouse events (isTrusted=true, works on React/Angular SPAs)
        const clickResult = await debuggerClick(tab.id, el.x, el.y, true);
        if (clickResult && clickResult.blokeret) return vagtSvar(params.selector, el, clickResult);
        if (clickResult && clickResult.fremmedRamme) return vagtSvar(params.selector, el, { blokeret: clickResult.fremmedRamme, iFremmedRamme: true, trykNaaet: clickResult.trykNaaet });
        if (clickResult && clickResult.vaek) return vaekSvar(params.selector, el);
        if (clickResult && clickResult.ikkeArmeret) return ikkeArmeretSvar(params.selector, el);
        return {
          method: el.method || 'debugger',
          tag: el.tag,
          text: el.text,
          // MAALT 21/8: `landed` blev allerede beregnet inde i debuggerClick og smidt vaek,
          // saa `click` svarede ok:true selv naar siden slet ikke reagerede. Nu foelger den med:
          // landed=false betyder "eventet blev sendt, men intet handler tog imod det".
          ...(clickResult || {}),
          // MAALT 9/9 (issue #19, fjerde gang samme fejlklasse efter select_option og fill):
          // `ok: true` stod hardkodet, og `landed` blev spredt ind bagefter. Klikket svarede
          // altsaa ja og nej i samme aandedrag, og en agent laeser `ok`.
          // Et element der forsvandt ER en virkning — derfor tæller `detached` som landet.
          // MAALT 12/9 af Astra (N1): `ok` stod FOER settle-vaerdien her og i click_xy, hvor select_option var immun -
          // saa et svar fra siden kunne bestemme vaerktoejets egen dom. Ikke naabart i dag, men det er samme klasse som
          // lige blev lukket for noten, og de tre steder var indbyrdes uens. Vaerktoejets vurdering staar nu sidst.
          ok: klikLandede(clickResult),
          ...(uvisVurdering(clickResult) || {}),
        };
      } catch (e) {
        // Fallback: synthetic click via chrome.scripting for anti-automation sites
        // (Apple ASC etc.) OR user-blocked-debugger scenarios.
        //
        // MÅLT 29/7: betingelsen var kun /Debugger detached/, men den HYPPIGSTE fejl hedder
        // "Debugger attach failed after 3 attempts" (kastes l.298) — altså når Chrome nægter
        // at koble debuggeren på overhovedet. De to strenge ligner hinanden og betyder næsten
        // det samme, men regexet ramte kun den ene, så fallbacken fyrede aldrig i det tilfælde
        // den var skrevet til: "user-blocked-debugger scenarios" står ordret i kommentaren
        // ovenfor, og det var netop dét den ikke dækkede.
        //
        // Konsekvens i praksis: klikker brugeren Cancel på Chromes debugger-banner ÉN gang,
        // husker Chrome det på tværs af extension-reloads, og hvert eneste klik fejler
        // permanent — selvom scriptingClick ville have virket hele tiden. Den bruger `func:`
        // og ikke en kode-streng, så den rammes ikke af sidens CSP.
        //
        // Prisen ved fallbacken er at klikket mister isTrusted=true. Det tjekker de færreste
        // sider, og et klik der virker på 95% af nettet slår et klik der aldrig virker.
        // MAALT 10/9 af Astra (anden runde), reproduceret: museknappen var sendt ned og op, CDP meldte
        // derefter afkobling - og reserveloesningen klikkede EN GANG TIL. To effekter, ok:true. Er
        // trykket sendt, kan klikket vaere landet; saa klikkes der ikke igen.
        if (e?.trykSendt) {
          return {
            ok: false, error: e.message, maybe_landed: true, method: 'debugger',
            note: 'The mouse click was sent, but the debugger detached afterwards. The click MAY have landed, ' +
                  'so it is not repeated. Check the page before clicking again.',
          };
        }
        // MAALT 11/9 i Chrome for Testing: en fane i baggrunden faar ikke Input.* - musebevaegelsen udloeber FOER
        // trykket er sendt. Intet klik kan vaere landet (trykSendt er falsk, se ovenfor), saa script-klikket er sikkert.
        const inputFristFoerTryk = erCdpFrist(e) && /: Input\./.test(e?.message || '');
        if (inputFristFoerTryk || /Debugger detached|Debugger attach failed|not attached/i.test(e?.message || '')) {
          // Ingen "ny adresse = klikket navigerede"-regel her. Astra (efterproevning af c1496d4): en UAFHAENGIG navigation
          // fjernede rammen foer scriptet koerte, og reglen svarede ok:true med nul handlinger. En afvisning beviser ikke at
          // scriptet koerte, og en ny adresse beviser ikke at det var klikket.
          // #100: el.click() kan holde executeScript aabent paa confirm() i en baggrundsfane.
          // R8: afsendelsen maales inde i scriptingClick, efter opslaget; stop rydder timer og lyttere.
          const udfald = await scriptingClickMedDialog(tab.id, params.selector, modtaget + 25000);
          if (udfald.boks && !udfald.stop) {
            const vurdering = dialogKlikVurdering(tab.id, udfald.boks, udfald.sendt);
            if (!udfald.sendt) {
              return { method: 'scripting-fallback', ok: false, error: 'dialog-before-click',
                fallbackFired: false, landed: false, maybe_landed: false,
                ...(vurdering.dialogInfo ? { dialog_open: vurdering.dialogInfo } : {}),
                note: 'A dialog appeared before the script click was sent. The click was not sent. ' +
                  (vurdering.dialogInfo
                    ? 'The page is paused: call browser_handle_dialog (accept or dismiss), then check the page.'
                    : vurdering.dialogUafgjort
                      ? 'The dialog state is unconfirmed. If the page is frozen, ask the user (browser_ask_user) to answer it in Chrome.'
                      : 'The dialog is gone; do not answer it again. Check the page.') };
            }
            return { method: 'scripting-fallback', ...vurdering, ok: false, ...uvisVurdering(vurdering) };
          }
          if (udfald.stop) {
            const hvorfor = { 'tab-closed': 'The tab was closed.', 'tab-closing': 'The tab is closing.',
              'debugger-detached': 'The debugger detached.', 'timeout': 'The click call reached its 25 second deadline.' }[udfald.stop];
            if (udfald.boks) {
              const vurdering = dialogKlikVurdering(tab.id, udfald.boks, udfald.sendt, udfald.stop);
              const uvis = uvisVurdering(vurdering);
              return { method: 'scripting-fallback', error: udfald.stop, ...vurdering, ok: false,
                ...uvis, note: hvorfor + ' ' + uvis.note };
            }
            return { method: 'scripting-fallback', ok: false, error: udfald.stop, fallbackFired: udfald.sendt,
              landed: udfald.sendt ? null : false, maybe_landed: udfald.sendt,
              note: hvorfor + (udfald.sendt
                ? ' A script click was sent and may have landed. It is not repeated. Check the page before clicking again.'
                : ' The click was not sent.') };
          }
          if (udfald.afvist) throw udfald.fejl;
          const r = udfald.svar;
          if (r.reason === 'covered') return daekketSvar(params.selector, r, 'scripting-fallback');
          if (r.reason === 'hidden') {
            return { ok: false, method: 'scripting-fallback', hidden: true, tag: r.tag,
              error: 'Element found but not visible (0x0) - a click would hit the page corner: ' + params.selector };
          }
          if (r.ok && !inputFristFoerTryk) {
            if (klikLandede(r)) return { ok: true, method: 'scripting-fallback', tag: r.tag, landed: true };
            // MAALT 17/9 mod Stripe Dashboard: her stod et bart `ok: true` naar klikket ikke var bevist, med
            // begrundelsen "samme svar som 1.29.0". Efter en time med "Debugger attach failed ... ghost" svarede
            // vaerktoejet {ok:true, tag:'DIV'} paa «Create key» - knappen blev aldrig trykket, siden stod uaendret.
            // Nabogrenen nedenfor kraevede allerede bevis; denne var bare aldrig blevet rettet.
            //
            // ⛔ Svaret er IKKE ok:false. Astra maalte 12/9 at en menu der aabner paa mousedown ellers meldes
            // mislykket, og saa klikker agenten igen og lukker den. Det er det TREDJE udfald, som resten af
            // klassen bruger: sendt, virkning unknown.
            const unknown = uvisVurdering(r);
            return {
              ok: true, method: 'scripting-fallback', tag: r.tag, landed: null, maybe_landed: true,
              note: (unknown?.note ? unknown.note + ' ' : '') +
                    'The debugger was blocked, so the click was sent with a script. The page showed no measurable ' +
                    'effect, so it is unknown whether it worked - some pages require a real click. Check the page ' +
                    'before clicking again.',
            };
          }
          if (r.ok) {
            // Sign-off 11/9 (Astra og Fable): paa en baggrundsfane svarede reserven ok:true, ogsaa naar siden intet gjorde
            // (handler der kraever isTrusted). 1.29.0 svarede med en fejl. Nu kraever ok samme bevis som de andre klikveje.
            // Viste siden ingen reaktion, er klikket alligevel sendt - saa det meldes som "kan vaere landet", ikke gentag blindt.
            if (klikLandede(r)) {
              return {
                ok: true, method: 'scripting-fallback', tag: r.tag, landed: true,
                note: 'The tab was in the background, so mouse events did not arrive. The click was performed with a script instead.',
              };
            }
            // MEASURED 2026-10-22 (developer.apple.com expedite-review form; demo/click-background-submit): the script
            // click submitted the form, but the page showed its spinner a moment after the click, and the fingerprint is
            // taken in the same instant as the click. The answer was ok:false with an error saying "try again", and the
            // agent's reflex is to click again - on a form without double-submit protection that sends it twice
            // (reproduced: two requests). No change at the moment of the click is no proof that nothing happened: it is
            // the third outcome, as in the debugger-blocked branch above (⛔ not ok:false).
            return {
              ok: true, method: 'scripting-fallback', tag: r.tag, landed: null, maybe_landed: true,
              note: 'The tab was in the background, so mouse events did not arrive and the click was sent with a script. ' +
                    'The page showed no change at the moment of the click - which is also what a page that reacts a moment ' +
                    'later looks like (a form that starts a request, a framework that renders after the event), so it is ' +
                    'unknown whether it worked. Check the page before clicking again: a second click can submit twice. If nothing ' +
                    'happened, the page may need a real click - call browser_switch_tab and click once more.',
            };
          }
        }
        throw e;
      }
    }

    case 'fill': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      const parsed = parseSelector(params.selector);

      // For text-based selectors, click the element first then type
      if (parsed.type === 'text') {
        let el = await resolveElement(tab.id, params.selector);
        if (!el) return { ok: false, error: 'Element not found: ' + params.selector, sent: false };
        // R61 (Opus, maalt i Chrome): fill text= klikkede paa overlayet og svarede ok:true.
        if (el.covered) return daekketSvar(params.selector, el);
        // #106 (P1): maales igen efter fremhaevningens pause, som i click.
        if (await omridsVis(kald, tab.id, port, { rekt: el.rekt, klik: { x: el.x, y: el.y }, tilslut: true })) {   // #106
          el = await resolveElement(tab.id, params.selector);
          if (!el) return { ok: false, error: 'Element not found: ' + params.selector, sent: false };
          if (el.covered) return daekketSvar(params.selector, el);
        }
        await debuggerEval(tab.id, fyldFoerKlik(el)).catch(() => {});
        const fillKlik = await debuggerClick(tab.id, el.x, el.y, true);
        if (fillKlik && fillKlik.blokeret) return vagtSvar(params.selector, el, fillKlik);
        if (fillKlik && fillKlik.fremmedRamme) return vagtSvar(params.selector, el, { blokeret: fillKlik.fremmedRamme, iFremmedRamme: true, trykNaaet: fillKlik.trykNaaet });
        if (fillKlik && fillKlik.vaek) return vaekSvar(params.selector, el);
        if (fillKlik && fillKlik.ikkeArmeret) return ikkeArmeretSvar(params.selector, el);
        await new Promise(r => setTimeout(r, 100));
        const klikBoks = staaendeBoks(tab.id);
        if (klikBoks) return fyldDialogSvar(tab.id, klikBoks, false);
        // R50: kun disabled foer skrivningen; readonly kan forsvinde ved fokus (se debuggerFill).
        if (await fieldBlocked(tab.id, null) === 'disabled') return fieldBlockedAnswer('disabled', 'debugger');
        const art = await debuggerEval(tab.id, feltArtUdtryk(null, { x: el.x, y: el.y })).catch(() => null);
        if (art && art.flyttet === true) return fokusFlyttetSvar('start');
        const afslag = skrivAfslag(art, params.value);
        if (afslag) return skrivAfslagSvar(afslag, 'debugger', true);
        let levering;
        try {
          if (!await rydFokusFelt(tab.id)) return fokusFlyttetSvar('toemning');
          levering = await debuggerType(tab.id, params.value);
        } catch (e) {
          // The field may be emptied by now (a page can also answer that with an alert), so a time limit here is not «nothing happened».
          const boks = (e && e.boks) || staaendeBoks(tab.id);
          if (boks) return fyldDialogSvar(tab.id, boks, true);
          if (!erCdpFrist(e)) throw e;
          return { ok: false, method: 'debugger', error: 'typing-interrupted', maybe_landed: true,
            note: `${e.message}. The field may be empty or hold only part of the text now, and keys that were on their way may still land: read it before you fill it again.` };
        }
        // MAALT 13/9 (Astras hul-audit): her stod `ok:true` uden at nogen havde set feltet.
        // Css-grenen laeser allerede vaerdien tilbage og skelner tomt fra fordoblet fra
        // formateret; tekst-grenen gjorde ikke. Et klik der landede paa noget andet end et
        // felt, eller en baggrundsfane der slugte tasterne, gav samme ja.
        const efterTekst = await debuggerEval(tab.id,
          `(() => { ${FYLD_FOKUS}
            const rig = (e) => e.contentEditable === 'true' || e.contentEditable === 'plaintext-only';
            if (flyttet && ('value' in m || rig(m))) a = m;
            if (a && rig(a)) return (${redigerbarTekst.toString()})(a);
            return a && "value" in a ? String(a.value) : null; })()`)
          .catch(() => undefined);
        if (efterTekst === undefined || efterTekst === null) {
          // R139 (Opus, MAALT): ogsaa et ulaeseligt felt faar at vide, hvordan linjeskiftene blev skrevet (udeladt eller mellemrum).
          return medLinjeskift({ ok: true, method: 'debugger', unknown: true,
            note: 'The text was sent, but the field could not be read afterwards, so it is unknown whether ' +
                  'it landed. Read the field with browser_execute_script if it matters.' }, params.value, levering ? levering.linjeskift : null);
        }
        if (efterTekst === String(params.value)) return { ok: true, method: 'debugger', value: efterTekst, actual: efterTekst };
        const ls = levering ? levering.linjeskift : null;
        if (await debuggerEval(tab.id, `(() => { ${FYLD_FOKUS} return flyttet; })()`).catch(() => null) === true) {
          return medLinjeskift({ ok: true, method: 'debugger', differs: true, focus_moved: true, value: efterTekst, actual: efterTekst,
            note: 'The page moved focus to another field while the text was being typed (the boxes for a code do that), so part of it went there. ' +
              'Read the page before going on.' }, params.value, ls);
        }
        const spaerret = await fieldBlocked(tab.id, null);
        if (spaerret) return fieldBlockedAnswer(spaerret, 'debugger');
        if (efterTekst === '' && kunLinjeskift(params.value)) return kunLinjeskiftSvar({ method: 'debugger' }, ls);
        if (efterTekst === '') {
          return medLinjeskift(tomtFeltSvar({ method: 'debugger' }, levering ? levering.landed : null,
            'The field was empty after the write, and the tool saw no key arrive. The click may not have hit a field, or the ' +
            'tab is in the background, where Chrome does not deliver keystrokes. Check the page before typing again (an ' +
            'editor can hide keys from the tool); if nothing happened there, call browser_switch_tab and try again.'), params.value, ls);
        }
        return medLinjeskift({ ok: true, method: 'debugger', differs: true, value: efterTekst, actual: efterTekst,
          note: 'The field contains something other than what was typed. The page has probably formatted ' +
                'the value - or something was already there.' }, params.value, ls);
      }

      // Always use debugger for input/textarea — React/Angular/Vue need real keyboard events
      try {
        await omridsVis(kald, tab.id, port, { css: parsed.selector, tilslut: true });   // #106
        const efterFyld = await debuggerFill(tab.id, parsed.selector, params.value);
        if (efterFyld?.dialog) return fyldDialogSvar(tab.id, efterFyld.dialog, efterFyld.sendt === true);
        if (efterFyld?.blocked) return fieldBlockedAnswer(efterFyld.blocked, 'debugger');
        if (efterFyld?.afslag) return skrivAfslagSvar(efterFyld.afslag, 'debugger');
        if (efterFyld?.fokusFlyttet) return fokusFlyttetSvar(efterFyld.fokusFlyttet);
        return medLinjeskift(fyldSvar(efterFyld?.value, params.value, { method: 'debugger' },
                        efterFyld?.rammeHoerte, efterFyld?.tasterLanded, efterFyld?.linjeskift), params.value, efterFyld?.linjeskift);
      } catch (e) {
        // A page behind a dialog answers nothing: the fallback below would wait for it until the server gave up (measured 25/12: 25-30 s).
        const midt = staaendeBoks(tab.id);
        if (midt) return fyldDialogSvar(tab.id, midt, true);
        // MAALT 10/9 af Astra: debugger-vejen timede ud, og reserveloesningen skrev saa hele
        // vaerdien med den native setter. Men Promise.race afbryder ikke — tastetrykkene fra
        // debugger-forsoeget kan lande BAGEFTER. Reproduceret: "X" blev til "XX", og kaldet
        // svarede ok:true. To regler: er vaerdien der allerede efter en frist, er vi faerdige;
        // og efter reserveloesningen laeses feltet igen, saa en fordobling ses i stedet for
        // at blive meldt som succes.
        // An invalid selector made both paths throw, and the answer was a bare null (2026-10-22, see ugyldigSelector).
        if (!erCdpFrist(e)) {
          const fejl = await ugyldigSelector(tab.id, parsed.selector);
          if (fejl) return ugyldigSvar(parsed.selector, fejl);
        }
        const laesFelt = async () => {
          const r = await safeExecuteScript(tab.id, (sel) => {
            const el = document.querySelector(sel);
            return el && 'value' in el ? el.value : null;
          }, [parsed.selector]).catch(() => null);
          return r && !r.cspBlocked ? r.result : null;
        };
        const fristUdloeb = erCdpFrist(e);
        if (fristUdloeb) await new Promise((r) => setTimeout(r, 400));
        // MAALT 11/9 af Astra (R5 F1): feltet laeses FOER reserveloesningen skriver. Det er det der skiller en
        // side der afviste vaerdien (feltet stod stille) fra en side der formaterede den (feltet aendrede sig).
        const foer = await laesFelt();
        if (fristUdloeb && foer === params.value) {
          return { ok: true, method: 'debugger', note: 'landed despite the timeout' };
        }
        // Fallback to executeScript if debugger fails
        const scriptResult = await safeExecuteScript(tab.id, (sel, val) => {
          const el = document.querySelector(sel);
          if (!el) return { ok: false, error: 'Element not found: ' + sel };
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          el.focus();
          // R50 (Astra, MAALT): reservevejen skrev med setteren i et readonly-felt og svarede ok:true.
          if (el.disabled || (el.matches && el.matches(':disabled'))) return { ok: false, blocked: 'disabled' };
          if (el.readOnly) return { ok: false, blocked: 'readonly' };
          // A <div> would take `value` as a plain property and read it back as written.
          const navn = String(el.localName || el.tagName || '').toLowerCase();
          if (navn && navn !== 'input' && navn !== 'textarea' && !el.isContentEditable && !navn.includes('-')) return { ok: false, notField: 'a <' + navn + '>' };
          // Use nativeInputValueSetter to bypass React controlled input
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, val); else el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        }, [parsed.selector, params.value]);
        if (scriptResult.cspBlocked) return { ok: false, error: e.message, method: 'debugger' };
        if (scriptResult.result?.blocked) return fieldBlockedAnswer(scriptResult.result.blocked, 'fallback');
        if (scriptResult.result?.notField) return skrivAfslagSvar(scriptResult.result, 'fallback');
        // Never a bare null: a fallback that threw has no result at all.
        if (!scriptResult.result?.ok) {
          // The debugger path threw before it typed: the element was never there.
          if (/^Element not found/.test(scriptResult.result?.error) && /^Element not found/.test(e?.message)) return { ...scriptResult.result, sent: false };
          return scriptResult.result || { ok: false, error: 'fill failed on both paths: ' + (e?.message || e), method: 'fallback' };
        }
        await new Promise((r) => setTimeout(r, 300));
        const endelig = await laesFelt();
        // Kun to sluttilstande er fejl. FORDOBLET: et forsinket Input.insertText landede efter
        // setteren ("X" -> "XX", reproduceret). TOEMT: et forsinket Cmd+A/Backspace ryddede feltet
        // igen. Alt andet — "5" der bliver til "5,00 kr", et telefonnummer med mellemrum — er
        // feltets egen formatering og maa ikke meldes som fejl.
        const v = String(params.value ?? '');
        if (typeof endelig === 'string' && endelig !== v) {
          const fordoblet = endelig === v + v || (v.length >= 3 && endelig.includes(v + v));
          if (fordoblet || (v && endelig === '')) {
            return {
              ok: false, method: 'fallback', error: fordoblet ? 'field-doubled' : 'field-cleared',
              expected: v, actual: endelig,
              note: 'A delayed key press from the debugger attempt landed after the fallback.',
            };
          }
          // Anden runde: "OLD" efter fill("NEW") blev kaldt formatering. Tredje og fjerde runde: hver regel for
          // "det er bare formatering" havde huller ("5" -> "15", "1.5" -> "15", Unicode-minus, "+45" -> "+1 45").
          // Femte runde (R5 F1): at melde ENHVER afvigelse som fejl gjorde korrekt formatering ("1.234,50 kr",
          // "+45 12 34 56 78") til ok:false, hvor 1.29.0 sagde ok. Skellet maales nu i stedet for at gaettes:
          //   stod feltet stille (foer === efter)  -> unknown, og det siges: afviger + uaendret (se nedenfor)
          //   aendrede det sig til noget andet     -> ok:true, men differs:true med den faktiske vaerdi
          // Kalderen faar altsaa aldrig en tavs succes paa en anden vaerdi end den der blev skrevet.
          // Sign-off 11/9 (Astra og Fable, begge reproduceret): feltet viste allerede "1.234,50 kr", fill("1234.5")
          // blev formateret tilbage til praecis det samme, og svaret var "siden tog ikke imod vaerdien" (1.29.0: ok).
          // Foer = efter kan ikke skelne en afvisning fra en vaerdi der allerede stod der i sidens format.
          // Kun en toemning der ikke skete er entydig: intet format goer "" til noget andet.
          if (typeof foer === 'string' && endelig === foer) {
            if (!v) {
              return {
                ok: false, method: 'fallback', error: 'field-shows-other', expected: v, actual: endelig,
                note: 'The field was meant to be cleared, but shows the same as before.',
              };
            }
            return {
              ok: true, method: 'fallback', value: endelig, differs: true, unchanged: true, expected: v, actual: endelig,
              note: 'The field showed the same before and after the write. Either the value was already there in the page\'s own ' +
                    'format, or the page did not accept it. Check `actual` before moving on.',
            };
          }
          return {
            ok: true, method: 'fallback', value: endelig, differs: true, expected: v, actual: endelig,
            ...(typeof foer === 'string' ? {} : { foer_ukendt: true }),
            note: 'The field changed, but shows different text than what was written - for example formatting ' +
                  '("5,00 kr", "+45 12 34 56 78") or a truncation. Check `actual` if the exact value matters.',
          };
        }
        return {
          ok: true, method: 'fallback', value: endelig ?? v,
          ...(typeof endelig === 'string' ? {} : { verificeret: false }),
        };
      }
    }

    case 'set_date': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
        return { ok: false, error: 'date must be ISO format YYYY-MM-DD, got: ' + params.date };
      }
      // Date() rolls 30 February over to March; a native field is emptied by it.
      const dag = new Date(params.date + 'T00:00:00Z');
      if (Number.isNaN(dag.getTime()) || dag.toISOString().slice(0, 10) !== params.date) {
        return { ok: false, error: 'invalid-date', note: `${params.date} is not a calendar date, so nothing was written.` };
      }

      // An invalid selector made the lookup itself throw, and the answer was a bare "Uncaught" (2026-10-22).
      let info;
      try {
        info = await getDateInputInfo(tab.id, params.selector);
      } catch (e) {
        const fejl = await ugyldigSelector(tab.id, params.selector);
        if (fejl) return ugyldigSvar(params.selector, fejl);
        throw e;
      }
      if (!info.found) return await ikkeFundet(tab.id, params.selector);
      await omridsVis(kald, tab.id, port, { css: params.selector });   // #106

      const tried = [];
      const iso = params.date;
      const [min, max] = [info.min, info.max].map((g) => /^\d{4}-\d\d-\d\d/.exec(g || '')?.[0] || '');
      if (/^date/.test(info.inputType) && ((min && iso < min) || (max && iso > max))) {
        return { ok: false, error: 'date-out-of-range', ...(min ? { min } : {}), ...(max ? { max } : {}), current_value: info.value,
          note: 'The date is outside the range the field accepts (min/max), so nothing was written.' };
      }

      // Path A: native <input type="date"> or <input type="datetime-local">
      if (info.tag === 'INPUT' && (info.inputType === 'date' || info.inputType === 'datetime-local')) {
        await setDateNative(tab.id, params.selector, iso);
        await new Promise(r => setTimeout(r, 200));
        const v = await readBackValue(tab.id, params.selector);
        tried.push({ path: 'native', value: v });
        if (v && v.startsWith(iso)) return { ok: true, method: 'native', value: v };
      }

      // Path B: masked text input — parse format and type via Input.insertText
      if (info.tag === 'INPUT' && !info.readOnly && !info.disabled) {
        const fmt = parsePlaceholderFormat(info.placeholder) || parsePlaceholderFormat(info.ariaLabel);
        if (fmt) {
          try {
            const maskeret = await setDateMaskedTyping(tab.id, params.selector, iso, fmt);
            if (maskeret && (maskeret.focusMoved || maskeret.focusUnknown)) {
              const v0 = await readBackValue(tab.id, params.selector).catch(() => null);
              const trin = { 'select-all': 'selecting the field\'s text', delete: 'deleting it', typing: 'typing the date' }[maskeret.step] || maskeret.step;
              const aendret = maskeret.changed;
              // Foer den foerste skrivende handling har vaerktoejet intet skrevet - uanset om felterne kunne laeses.
              const hvad = maskeret.step === 'select-all' ? 'Nothing was cleared or typed.'
                : aendret === null || aendret === undefined ? 'What had been changed by then could not be read.'
                : aendret.length === 0 ? 'Nothing was cleared or typed.'
                  : 'Changed so far: ' + aendret.map((c) => `${c.target ? 'the date field' : (c.tag + (c.id ? '#' + c.id : ''))} ` +
                    `(before ${JSON.stringify(c.value_before)}, now ${JSON.stringify(c.value)})`).join('; ') + '.';
              const hvor = maskeret.focused ? ` (${maskeret.focused.tag}${maskeret.focused.id ? '#' + maskeret.focused.id : ''})` : '';
              return { ok: false, error: maskeret.focusMoved ? 'focus-moved' : 'focus-unknown', step: maskeret.step,
                current_value: v0, value_before: info.value, field_changed: v0 !== null && v0 !== info.value,
                ...(maskeret.focused ? { focused: maskeret.focused } : {}), ...(aendret ? { changed: aendret } : {}),
                note: (maskeret.focusMoved
                  ? `Before ${trin}, focus was no longer on the field: the page moved it to another element${hvor}. `
                  : `Before ${trin}, where focus is could not be read. `) +
                  `The tool stopped there, so nothing more was typed. ${hvad} Check how the page wants the date entered ` +
                  '(a date picker, perhaps), and use browser_click or browser_fill on that.' };
            }
            await new Promise(r => setTimeout(r, 250));
            const v = await readBackValue(tab.id, params.selector);
            tried.push({ path: 'masked', format: fmt.order.join(fmt.sep), value: v });
            if (valueLooksLikeIso(v, iso, fmt)) return { ok: true, method: 'masked', value: v, format: fmt.order.join(fmt.sep) };
          } catch (e) {
            // MAALT 10/9 af Astra: en frist her betyder ikke at intet skete. Tastetrykkene kan
            // allerede staa i feltet, og saa ville kalender-vejen nedenfor saette datoen EN GANG
            // TIL. Laes feltet foer vi proever noget andet.
            const v = await readBackValue(tab.id, params.selector).catch(() => null);
            tried.push({ path: 'masked', error: e.message, value: v });
            if (valueLooksLikeIso(v, iso, fmt)) {
              return { ok: true, method: 'masked', value: v, format: fmt.order.join(fmt.sep), note: 'landed despite an error while sending' };
            }
          }
        } else {
          tried.push({
            path: 'masked',
            skipped: true,
            reason: 'no-parseable-format',
            placeholder: info.placeholder,
            ariaLabel: info.ariaLabel,
          });
        }
      } else {
        tried.push({
          path: 'masked',
          skipped: true,
          reason: info.tag !== 'INPUT' ? 'not-input-element' : (info.readOnly ? 'readonly' : 'disabled'),
        });
      }

      // Path C: calendar-picker navigation
      if (!params.skip_picker) {
        // Fjerde runde (Astra): kalender-grenen glemte feltets format, saa 01/12/2026 blev godkendt som 12. januar.
        const kendtFormat = parsePlaceholderFormat(info.placeholder) || parsePlaceholderFormat(info.ariaLabel);
        // R125 (Opus, MAALT i Chrome): kalenderens klik kunne kaste (frist paa en skjult fane), og kaldet endte som en raa
        // fejl - mens den maskerede vej allerede havde skrevet i feltet. Fejlen er nu et svar, der siger hvad feltet indeholder.
        let r;
        try { r = await setDatePicker(tab.id, params.selector, iso); } catch (e) { r = { ok: false, error: e.message }; }
        await new Promise(r2 => setTimeout(r2, 200));
        const v = await readBackValue(tab.id, params.selector).catch(() => null);
        tried.push({ path: 'picker', ...r, value: v });
        if (r.ok && valueLooksLikeIso(v, iso, kendtFormat)) return { ok: true, method: 'picker', value: v, navAttempts: r.navAttempts };
      }

      const visibleErrors = await collectVisibleErrors(tab.id, params.selector).catch(() => []);
      const finalValue = await readBackValue(tab.id, params.selector).catch(() => null);
      // R125: et fejlsvar maa ikke efterlade en halvt skrevet vaerdi uden at sige det.
      const aendret = finalValue !== null && finalValue !== info.value;
      return {
        ok: false,
        error: 'all-paths-failed',
        tried,
        current_value: finalValue,
        value_before: info.value,
        hint: 'If the field takes typed text, send the date in the field\'s own format with browser_fill. A datetime-local ' +
          'field needs a time too: set YYYY-MM-DDTHH:mm with browser_execute_script and read it back.',
        ...(aendret ? { field_changed: true,
          note: `No path set the date, but the field no longer holds what it did before (before: ${JSON.stringify(info.value)}, ` +
                `now: ${JSON.stringify(finalValue)}): a path wrote part of a value. Correct the field before trying again.` } : {}),
        visible_errors: visibleErrors,
        input_info: info,
      };
    }

    case 'dismiss_overlays': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      const scope = params.scope || 'non_critical';
      if (scope !== 'non_critical' && scope !== 'aggressive') {
        return { ok: false, error: 'invalid-scope', sent: false, note: 'scope must be "non_critical" (default) or "aggressive". Nothing was clicked.' };
      }
      const maxPasses = params.max_passes ?? 3;
      const r = await dismissOverlays(tab.id, scope, maxPasses);
      return { ok: true, dismissed: r.dismissed, skipped: r.skipped, count: r.dismissed.length };
    }

    case 'set_combobox': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      if (!params.selector) return { ok: false, error: 'selector required' };
      // FUNDET 13/9 af Astra: vagten var `!params.values && !params.value`, og `![]` er falsk.
      // En tom liste slap igennem, loekken koerte nul gange, og `[].every(...)` er sandt - saa
      // vaerktoejet svarede ok:true uden at have roert siden overhovedet.
      const values = Array.isArray(params.values) ? params.values
        : (params.value !== undefined && params.value !== null && params.value !== '' ? [params.value] : []);
      if (values.length === 0) {
        return { ok: false, error: 'value or values required',
          note: 'Provide at least one value. An empty list is not a performed action.' };
      }
      const r = await setCombobox(tab.id, params.selector, values, {
        multi: !!params.multi,
        query_chars: params.query_chars,
        // MAALT 22/8: wait_ms blev tavst kasseret her. Skemaet lover parameteren, og
        // setCombobox laeser opts.wait_ms — men handleren videregav den ikke, saa
        // ventetiden stod altid paa standarden 3000 ms. En agent der bad om laengere
        // tid til en langsom liste fik den ikke, og fik ingen besked om det.
        wait_ms: params.wait_ms,
        // #106: foer hvert klik paa feltet. Kun den foerste vaerdi tager pausen (S2); tilslut: debuggerClick tilslutter lige efter (N3).
        omrids: (el, udenPause) => omridsVis(kald, tab.id, port, { rekt: el.rekt, klik: { x: el.x, y: el.y }, tilslut: true, udenPause: !!udenPause }),
      });
      const visibleErrors = r.ok ? [] : await collectVisibleErrors(tab.id, params.selector);
      return r.ok ? r : { ...r, visible_errors: visibleErrors };
    }

    case 'drop_file': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      const files = Array.isArray(params.files) ? params.files
                  : [params.files || params.file || params.file_path].filter(Boolean);
      if (!files[0]) return { ok: false, error: 'files or file required' };
      const v = await filVaelger(tab.id, params.selector || 'body', 'trigger-not-found');   // #131
      if (v.svar) return v.svar;
      try {
        await omridsVis(kald, tab.id, port, { css: v.css, tilslut: true });   // #106
        return await dropFileOnTarget(tab.id, v.css, files);
      } finally { await fjernFilMaerke(tab.id, v); }
    }

    case 'wait': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      // R173: hoejst 60 s - serveren venter tilsvarende (se index.js).
      const timeout = Math.min(Number(params.timeout) || 10000, 60000);
      const sel = params.selector;
      // 1.33 (privat rapport 2.1): standard er «synlig»; state: 'attached' venter som foer kun paa, at det findes paa siden.
      // R173 (Opus): en ukendt state (fx Playwrights 'hidden' eller 'detached') betoed stille «visible» - en agent, der ventede
      // paa, at en spinner forsvandt, fik found:true, mens den snurrede.
      if (params.state != null && params.state !== 'visible' && params.state !== 'attached') {
        throw new Error(`state must be "visible" or "attached", not ${JSON.stringify(params.state)}. browser_wait waits for ` +
          'something to appear; to wait for something to go away, poll browser_get_page_content or browser_execute_script.');
      }
      const kunPaaSiden = params.state === 'attached';
      const p = parseSelector(sel);
      const start = Date.now();
      let sidst = null;
      // #85 (review 30/10, redone on the 1.33 loop): a selector that is not valid CSS made every poll throw, and wait ran
      // its whole timeout to found:false. ventMaal answers every valid selector, so only a poll with no answer is checked,
      // and only once.
      let geprueft = false;
      while (Date.now() - start < timeout) {
        // Text-based selectors use debugger directly
        let r, method;
        if (p.type === 'text') {
          r = await debuggerEval(tab.id, `(${ventMaal})(null, ${JSON.stringify(p.text)}, ${JSON.stringify(p.tag)})`);
          method = 'debugger';
        } else {
          const scriptResult = await safeExecuteScript(tab.id, ventMaal, [p.selector, null, null]);
          if (scriptResult.cspBlocked) {
            try {
              r = await debuggerEval(tab.id, `(${ventMaal})(${JSON.stringify(p.selector)}, null, null)`);
            } catch (e) {
              const fejl = await ugyldigSelector(tab.id, p.selector);
              if (fejl) return { found: false, ...ugyldigSvar(p.selector, fejl) };
              throw e;
            }
            method = 'debugger';
          } else r = scriptResult.result;
          if (!r && !geprueft) {
            geprueft = true;
            const fejl = await ugyldigSelector(tab.id, p.selector);
            if (fejl) return { found: false, ...ugyldigSvar(p.selector, fejl) };
          }
        }
        if (r) sidst = r;
        if (r && (kunPaaSiden ? r.paaSiden : r.synlig)) {
          return { found: true, visible: !!r.synlig, ...(method ? { method } : {}) };
        }
        await new Promise(r => setTimeout(r, 500));
      }
      if (sidst && sidst.paaSiden && !kunPaaSiden) {
        return { found: false, on_page_but_hidden: true, note: 'The selector matches something on the page, but nothing ' +
          'that can be seen: it is display:none, visibility:hidden, opacity 0, smaller than 2 px, or moved outside the page. ' +
          'Pass state: "attached" to wait only for it to exist.' };
      }
      return { found: false };
    }

    case 'press_key': {
      // EKSPERIMENT 21/8: aktiverer IKKE fanen. Kommentaren her sagde at Chrome ellers
      // sender tastetrykket til den aktive fane — det maales nu i stedet for at antages.
      const tab = await getSessionTab(port, false);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      // R125 (Opus, MAALT i Chrome): "Space" er ikke en DOM-key - siden fik e.key "", leveringsbeviset ventede paa "Space", og
      // svaret var key-not-delivered, selv om keydown 32 landede. Mellemrumstasten er " " (code "Space"), som paa et tastatur:
      // i et felt skriver den et mellemrum.
      const navn = tastNavn(params.key);
      if (navn === null) {
        return { ok: false, key: params.key ?? null, landed: false, error: params.key ? 'unknown-key' : 'missing-key',
          note: 'Nothing was sent. `key` is one character (for example "a" or ",") or a key name: Enter, Tab, Escape, Space, ' +
                'Backspace, Delete, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Home, End, PageUp, PageDown, Insert, F1-F24. ' +
                'Modifiers are parameters of their own (ctrl, shift, alt, meta: true), not part of `key`.' };
      }
      const key = navn === 'Space' ? ' ' : navn;
      let modifiers = (params.ctrl ? 2 : 0) | (params.alt ? 1 : 0) | (params.shift ? 8 : 0) | (params.meta ? 4 : 0);

      // v1.22: Chrome requires windowsVirtualKeyCode for navigation/system keys to trigger scroll/form-submit behavior.
      // #76: tastkode, code og Shift kommer fra den faelles fysiskTast (samme regel som fill's tegn-for-tegn-skrivning).
      // #68 (arasmileska, MAALT 13/10 i headless Chrome paa macOS): ctrl/meta+a sendte `text: 'a'` og ingen tastkode. Paa
      // Windows indsatte Chrome et «a»; paa macOS skete intet - og svaret var landed:true begge steder. En genvej har ingen
      // tekst, bogstaver og cifre faar deres tastkode, og de fem redigeringsgenveje sendes som Chromes egen kommando:
      // kun `commands` udloeste markeringen paa macOS (uden: markering 3-3, med: 0-3, baade med Cmd og Ctrl).
      const genvej = !!(params.ctrl || params.meta || params.alt);
      const etTegn = typeof key === 'string' && [...key].length === 1;   // R125: ét kodepunkt - ogsaa "😀"
      const stort = etTegn ? key.toUpperCase() : '';
      const bogstav = etTegn && stort >= 'A' && stort <= 'Z';
      const ciffer = etTegn && key >= '0' && key <= '9';
      // #76 (arasmileska, MAALT i aegte headless Chrome): tegnsaetning fik ingen tastkode (keyCode 0) og code = selve tegnet,
      // som Chrome ikke kender - et tag-felt, der lytter paa keyCode 188, fik aldrig sit komma. Se fysiskTast. En eksplicit
      // code vinder; et tegn uden for US-layoutet faar ingen code.
      const fysisk = fysiskTast(key);
      const vkParams = tastkodeFelter(fysisk.vk);
      const kode = params.code || fysisk.code;
      if (fysisk.shift) modifiers |= 8;   // #76: det skiftede tegn holder Shift nede
      // #76: Chromes egen Enter baerer text "\r" - uden den kommer intet keypress (13). En genvej faar stadig ingen tekst (#68).
      const tekst = genvej ? '' : key === 'Enter' ? '\r' : etTegn ? key : '';
      const REDIGERING = { A: 'selectAll', C: 'copy', X: 'cut', V: 'paste', Z: 'undo', Y: 'redo' };
      // R93 (Astra, laest i Chromium): med Shift er det en anden genvej (Ctrl+Shift+V = indsaet uden formatering). Kun
      // Shift+Z (redo) faar en kommando; andre Shift-kombinationer gaar til Chromes egen tastbinding (paa Windows/Linux).
      let kommando = (params.ctrl || params.meta) && !params.alt && bogstav && (!params.shift || stort === 'Z')
        ? REDIGERING[stort] : undefined;
      if (kommando === 'undo' && params.shift) kommando = 'redo';

      // MAALT 10/9 af Astra: keyDown og keyUp stod i samme try. Timede keyDown ud — og det
      // kan det, selv naar tasten LANDEDE (Enter der sender en formular) — blev keyUp aldrig
      // sendt. En tast der kun er trykket ned, er en tast der haenger. Nu sendes keyUp altid,
      // og svaret siger om nedtrykket fejlede i stedet for at kaste raat.
      await debuggerAttach(tab.id);
      // Armeres FOER trykket. Fejler injektionen, bliver svaret unknown - aldrig et falskt ja.
      const bevisId = await armerTastBevis(tab.id, key).catch(() => null);
      let tastFejl = null;
      try {
        try {
          await cdpSend(tab.id, 'Input.dispatchKeyEvent', {
            type: 'keyDown',
            key,
            code: kode,
            modifiers,
            text: tekst,
            ...(key === 'Enter' && tekst ? { unmodifiedText: tekst } : {}),
            ...vkParams,
            ...(kommando ? { commands: [kommando] } : {}),
          });
        } catch (e) { tastFejl = e; }
        try {
          await cdpSend(tab.id, 'Input.dispatchKeyEvent', {
            type: 'keyUp',
            key,
            code: kode,
            modifiers,
            ...vkParams,
          });
        } catch (e) { if (!tastFejl) tastFejl = e; }
      } finally {
        await debuggerDetach(tab.id);
      }
      if (tastFejl) {
        const frist = erCdpFrist(tastFejl);
        return {
          ok: false, key, error: tastFejl.message,
          ...(frist ? { maybe_landed: true,
            note: 'Chrome did not acknowledge in time. The key may still have worked ' +
                  '(for example a form that was submitted) - check the page before pressing again.' } : {}),
        };
      }
      // Vaerktoejets egen dom SIDST, som i click: kvitteringen fra Chrome er ikke et bevis.
      const bevis = bevisId ? await laesTastBevis(tab.id, bevisId) : { landed: null };
      if (bevis.landed === true) {
        return { ok: true, key, landed: true, ...(kommando ? { shortcut: kommando } : {}),
          ...(bevis.navigeret ? { note: 'The page navigated on the key press.' } : {}) };
      }
      if (bevis.landed === null) {
        return { ok: true, key, landed: null, maybe_landed: true, ...(kommando ? { shortcut: kommando } : {}),
          note: 'The key was sent, but whether the page received it could not be read. ' +
                'Check the page before pressing again.' };
      }
      return { ok: false, key, landed: false, error: 'key-not-delivered',
        note: 'Chrome acknowledged the keystroke, but no listener in the tab received it. The tab is ' +
              'probably in the background, and Chrome does not deliver mouse or keyboard input to a tab that is not ' +
              'the visible one in its window. Call browser_switch_tab and press again.' };
    }

    case 'scroll': {
      // v1.22: NO activate — CDP Input.dispatchMouseEvent goes via debugger directly to target,
      // doesn't need active tab. Re-activating on every scroll-call destabilizes debugger.
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      // Scroll to element
      if (params.selector) {
        const el = await resolveElement(tab.id, params.selector);
        if (!el) return await ikkeFundet(tab.id, params.selector);
        return { ok: true, scrolled_to: params.selector };
      }
      // Scroll by pixels using CDP mouseWheel — split into smaller steps so IntersectionObservers fire.
      // FB/Twitter/IG only trigger lazy-load on continuous wheel events, not a single large delta.
      const dx = params.x || 0;
      const dy = params.y || 0;
      // Hvor stod siden FOER vi roerte den? Uden det tal kan reserveloesningen ikke vide
      // hvor meget hjulet naaede, og ender med at rulle for langt.
      // MAALT 10/9: her stod `.catch(() => ({x:0,y:0}))`. Et opdigtet nulpunkt er vaerre end
      // ingen: stod siden paa 500 og laesningen fejlede, ville reserveloesningen rulle OP.
      const start = await debuggerEval(tab.id, '({x: window.scrollX, y: window.scrollY})')
        .catch(() => null);
      const startKendt = !!start && typeof start.y === 'number';
      const startX = startKendt ? start.x : 0, startY = startKendt ? start.y : 0;
      // MAALT 19/9: et hjul der faldt paa fristen i en baggrundsfane blev leveret SENERE, da
      // fanen kom frem - en ekstra rulning ingen havde bedt om. Reproduceret: 0 -> 300 via
      // reserveloesningen, og efter switch_tab stod siden paa 600 uden et nyt kald.
      // Vi kan ikke afbryde en CDP-kommando vi har opgivet. Men vi kan lade vaere med at sende
      // den: er fanen ikke den aktive i sit vindue, leverer Chrome beviseligt ikke Input.* dertil
      // (maalt 11/9), saa hjulet er spildt uanset. Vi springer det over, ruller aerligt med
      // scrollTo, og siger hvorfor - i stedet for at efterlade et spoegelse i koeen.
      // ⚠️ Kun paa det vi HAR maalt. Om en AKTIV fane i et daekket vindue faar input, ved vi
      // ikke, saa den behandles som foer: send hjulet og lad fristen doemme.
      let springHjulOver = false;
      try {
        const f = await chrome.tabs.get(tab.id);
        springHjulOver = !!f && f.active === false;
      } catch { springHjulOver = false; }
      try {
        // MAALT 19/9: foerste rettelse skrev en GENVEJ her - egen scrollTo, eget svar. To
        // proever fangede den med det samme: den svarede ok:true selv naar rulningen fejlede,
        // og rapporterede den oenskede position frem for den faktiske. En parallel sti ved
        // siden af den aerlige er en ny loegn, ikke en rettelse. Nu kastes der i stedet, saa
        // den reserveloesning der ALLEREDE er bevist aerlig, goer arbejdet.
        if (springHjulOver) {
          throw new Error('the tab is not the active one in its window: Chrome does not deliver wheel events there, ' +
            'and a wheel sent now would land when the tab came forward - as an extra scroll you did not ask for. ' +
            'It was therefore not sent at all. A feed that loads on wheel hears NOTHING here; call browser_switch_tab first.');
        }
        await debuggerAttach(tab.id);
        const STEP_SIZE = 300; // pixels per wheel-event (matches a typical mouse-wheel notch)
        const totalSteps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / STEP_SIZE));
        const stepX = dx / totalSteps;
        const stepY = dy / totalSteps;
        for (let i = 0; i < totalSteps; i++) {
          await cdpSend(tab.id, 'Input.dispatchMouseEvent', {
            type: 'mouseWheel', x: 400, y: 300, deltaX: stepX, deltaY: stepY,
          });
          // Small delay between wheel-events so IntersectionObserver + lazy-load XHRs can fire
          if (i < totalSteps - 1) await new Promise(r => setTimeout(r, 80));
        }
        // After last wheel-event, give FB/Twitter/IG ~600ms to start lazy-load XHRs
        // before any subsequent commands run (caller often scrapes immediately after)
        await new Promise(r => setTimeout(r, 600));
      } catch (e) {
        // MAALT 9/9 af reviewet: her stod `window.scrollBy(dx, dy)` — altsaa "rul det HELE igen".
        // Promise.race afbryder ikke det kald den opgiver, saa hjultrin der allerede virkede
        // bliver liggende. Reproduceret: scroll({y:600}), foerste trin flyttede 300 uden at
        // kvittere, fallbacken lagde 600 oveni = 900 faktisk, 600 rapporteret.
        // scrollTo mod en beregnet MAAL-position er idempotent: har hjulet allerede rullet
        // halvdelen, ruller vi kun resten.
        // MAALT 10/9 af Astra, i MIN egen rettelse fra fire timer foer: her stod
        // `.catch(() => null)` og derefter `ok: true` ubetinget. Fejlede ogsaa
        // reserveloesningen, svarede vaerktoejet succes med nul rullede pixels.
        // Femte gang samme fejlklasse paa én dag — og den her var min.
        // MAALT 10/9 af Astra (anden runde), reproduceret: kunne starten ikke laeses, blev der
        // rullet RELATIVT - og hjultrin der allerede var landet blev lagt oveni (500 -> 1400 ved
        // y:600). Flaget start_ukendt dokumenterede risikoen uden at forhindre den. Uden kendt
        // start findes ingen rulning der kan gentages uden at rulle dobbelt, saa der rulles ikke.
        if (!startKendt) {
          return {
            ok: false, method: 'fallback', error: 'scroll-unknown', start_unknown: true, wheel_error: e.message,
            hint: 'The wheel call did not answer, and the start position could not be read, so the page MAY have ' +
                  'scrolled. Read window.scrollY with browser_execute_script, then scroll the remainder.',
          };
        }
        const landede = await debuggerEval(tab.id, `(() => {
          const foer = { x: window.scrollX, y: window.scrollY };
          window.scrollTo(${startX} + ${dx}, ${startY} + ${dy});
          return { foer, efter: { x: window.scrollX, y: window.scrollY } };
        })()`).catch((fejl) => ({ fejl: fejl?.message || String(fejl) }));

        if (!landede || landede.fejl) {
          return {
            ok: false, method: 'fallback', error: 'scroll-failed',
            wheel_error: e.message,
            fallback_fejl: landede?.fejl || 'the fallback did not answer',
          };
        }
        // MAALT 11/9 af Astra (e2e-review): med blød rulning (scroll-behavior: smooth) naar siden foerst maalet over de naeste
        // billeder. Laest i samme oejeblik blev en rulning der lykkedes meldt som "bunden er maaske naaet" (1.29.0: ok).
        // Positionen laeses igen hvert 100 ms, til maalet er naaet eller siden staar stille - hoejst ca. 1 s.
        // Astra (efterproevning af c826f63): bundet af et ANTAL forsoeg kom en side med langsomme opslag over serverens 30 s
        // (1.29.0: svar efter 3 s). Genlaesningen er bundet af tid.
        const roSlut = Date.now() + 1000;
        while (Date.now() < roSlut && !(landede.efter.x === startX + dx && landede.efter.y === startY + dy)) {
          await new Promise((r) => setTimeout(r, 100));
          const nu = await debuggerEval(tab.id, '({x: window.scrollX, y: window.scrollY})').catch(() => null);
          if (!nu || typeof nu.y !== 'number') break;
          const stille = nu.x === landede.efter.x && nu.y === landede.efter.y;
          landede.efter = nu;
          if (stille) break;
        }
        const flyttede = landede.efter.x !== landede.foer.x || landede.efter.y !== landede.foer.y;
        const alleredeFremme = !flyttede && startKendt &&
          landede.efter.x === startX + dx && landede.efter.y === startY + dy;
        // Astra (efterproevning af cf5b98a): en animation der gik frem, tilbage og foerst naaede maalet efter 1,6 s, fik
        // svaret ok:false "siden flyttede sig ikke" (1.29.0: ok:true). En rulning der ER sendt, meldes aldrig som fiasko.
        // Kan bevaegelsen ikke ses inden for ventetiden, er svaret unknown - samme aerlighed som maaske_landet paa klik.
        return {
          ok: true,
          method: 'fallback', fallback_reason: e.message,
          position: landede.efter, foer: landede.foer,
          ...(flyttede || alleredeFremme ? {} : {
            unknown: true,
            note: 'The scroll was sent, but the position was unchanged when we answered: either a smooth scroll is still running, ' +
                  'or the bottom has been reached. Read window.scrollY with browser_execute_script if the exact position matters.',
          }),
        };
      }
      // MAALT 13/9 (Astras hul-audit): her stod `ok:true, scrolled:{x:dx,y:dy}` - altsaa det
      // vaerktoejet BAD om, ikke det siden endte paa. Kvitteringen fra hjulet er ikke et bevis;
      // et element der sluger hjulet, en side der allerede er i bunden, eller en baggrundsfane
      // giver samme falske ja. Reservevejen laeser allerede positionen; den gode sti gjorde ikke.
      const slut = await debuggerEval(tab.id, '({x: window.scrollX, y: window.scrollY})').catch(() => null);
      if (!slut || typeof slut.y !== 'number') {
        return { ok: true, scrolled: { x: dx, y: dy }, method: 'mouseWheel-stepped', unknown: true,
          note: 'The scroll was sent, but the position could not be read afterwards. Read window.scrollY ' +
                'with browser_execute_script if the exact position matters.' };
      }
      const rykkede = !startKendt || slut.x !== startX || slut.y !== startY;
      const iMaal = startKendt && slut.x === startX + dx && slut.y === startY + dy;
      return { ok: true, method: 'mouseWheel-stepped', position: slut,
        ...(startKendt ? { foer: { x: startX, y: startY } } : {}),
        ...(rykkede || iMaal ? {} : {
          unknown: true,
          note: 'The scroll was sent, but the page was in the same place when we answered: either a smooth ' +
                'scroll is still running, the bottom has been reached, or the tab is in the background. Read ' +
                'window.scrollY with browser_execute_script if the position matters.',
        }) };
    }

    // ── v1.26 "superior" tools ──────────────────────────────────────────────
    // to the MCP server — only lengths and shape booleans. Born from the 2026-07-27
    // Azure-secret night: the agent must be able to move a credential from page to
    // field without the value ever entering the LLM context or transcript.

    case 'double_click': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      let el = await resolveElement(tab.id, params.selector);
      if (!el) return await ikkeFundet(tab.id, params.selector);
      if (el.covered) return daekketSvar(params.selector, el);   // R57: musen ville ramme det der ligger oeverst
      await debuggerAttach(tab.id);
      await omridsVis(kald, tab.id, port, { rekt: el.rekt });   // #106
      const { x, y } = el;
      // R64: vagten binder haendelserne til maalet; kan den ikke armeres, bruges fanebeviset som foer.
      const vagtD = await armerMaalVagt(tab.id, x, y, VAGT_KLIK);
      if (vagtD && vagtD.daekket) return vagtSvar(params.selector, el, { blokeret: vagtD.daekket, foerSendt: true });
      if (vagtD && vagtD.vaek) return vaekSvar(params.selector, el);
      if (!vagtD || !vagtD.armet) { await debuggerDetach(tab.id); return ikkeArmeretSvar(params.selector, el); }
      let laestD = null, andetHoldtTilbage = false;
      // The guard lives in this document only: a second click on the next page is judged by nobody.
      const dokD = await hovedRamme(tab.id);
      const navD = navNr(tab.id);
      try {
        await cdpSend(tab.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await new Promise(r => setTimeout(r, 30));
        // Proper dblclick: two press/release pairs with escalating clickCount.
        await dispatchTaalmodigt(tab.id, { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
        await dispatchTaalmodigt(tab.id, { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
        await new Promise(r => setTimeout(r, 40));
        andetHoldtTilbage = navSiden(tab.id, navD).some((n) => n.nytDokument || !dokD || n.frameId === dokD.id);
        if (!andetHoldtTilbage) {
          await dispatchTaalmodigt(tab.id, { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 2 });
          await dispatchTaalmodigt(tab.id, { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 2 });
          if (vagtD && vagtD.armet) laestD = await laesMaalVagt(tab.id, x, y);
        }
      } finally {
        if (vagtD && vagtD.armet && !laestD) await laesMaalVagt(tab.id);   // R65: aldrig en efterladt vagt
      }
      if (andetHoldtTilbage) {
        return { ok: false, error: 'second-click-not-sent', double_clicked: false, landed: null, maybe_landed: true, tag: el.tag, text: el.text,
          note: 'The first click started loading a page, so the second click was not sent (it could have hit that page). ' +
                'No double-click happened; the first click may have acted. Read the page before doing anything else.' };
      }
      const db = vagtBevis(laestD, ['dblclick']);
      if (db.blokeret) return vagtSvar(params.selector, el, db);
      return haendelsesSvar(db, 'double-click-not-delivered',
        { double_clicked: db.landed === true, tag: el.tag, text: el.text });
    }

    case 'right_click': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      let el = await resolveElement(tab.id, params.selector);
      if (!el) return await ikkeFundet(tab.id, params.selector);
      // R66 (Opus, maalt i Chrome): et hoejreklik klikker ikke en kontrol inde i maalet - contextmenu bobler gennem maalet.
      if (el.covered && !el.covered.inside) return daekketSvar(params.selector, el);   // R57: musen ville ramme det der ligger oeverst
      await debuggerAttach(tab.id);
      await omridsVis(kald, tab.id, port, { rekt: el.rekt });   // #106
      const { x, y } = el;
      const vagtR = await armerMaalVagt(tab.id, x, y, VAGT_KLIK, 10000, true);   // R64, som double_click
      if (vagtR && vagtR.daekket) return vagtSvar(params.selector, el, { blokeret: vagtR.daekket, foerSendt: true });
      if (vagtR && vagtR.vaek) return vaekSvar(params.selector, el);
      if (!vagtR || !vagtR.armet) { await debuggerDetach(tab.id); return ikkeArmeretSvar(params.selector, el); }
      let laestR = null;
      try {
        await cdpSend(tab.id, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await new Promise(r => setTimeout(r, 30));
        await dispatchTaalmodigt(tab.id, { type: 'mousePressed', x, y, button: 'right', buttons: 2, clickCount: 1 });
        await dispatchTaalmodigt(tab.id, { type: 'mouseReleased', x, y, button: 'right', buttons: 0, clickCount: 1 });
        if (vagtR && vagtR.armet) laestR = await laesMaalVagt(tab.id, x, y);
      } finally {
        if (vagtR && vagtR.armet && !laestR) await laesMaalVagt(tab.id);   // R65: aldrig en efterladt vagt
      }
      const hb2 = vagtBevis(laestR, ['contextmenu']);
      if (hb2.blokeret) return vagtSvar(params.selector, el, hb2);
      const svarH = haendelsesSvar(hb2, 'right-click-not-delivered',
        { right_clicked: hb2.landed === true, tag: el.tag, text: el.text });
      // Den gamle note gaelder stadig naar haendelsen LANDEDE: Chromes egen menu aabner ikke via CDP.
      if (svarH.landed === true) svarH.note = 'the contextmenu event landed; Chrome\'s own menu does not open through CDP - menus built inside the page (OWA, web apps) do';
      return svarH;
    }

    case 'click_xy': {
      // Raw coordinate click — the escape hatch for custom widgets whose buttons
      // resist every selector strategy (Azure portal dialogs, KO-bound divs).
      // Coordinates come from the caller's own screenshot analysis.
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      if (typeof params.x !== 'number' || typeof params.y !== 'number') {
        return { ok: false, error: 'x and y (numbers, CSS pixels in viewport) are required' };
      }
      // MAALT 10/9: debuggerClick maaler om klikket landede, men svaret blev smidt vaek og
      // `ok: true` stod hardkodet — samme fejl som `click` havde (issue #19). Samme regel her.
      let klik;
      await omridsVis(kald, tab.id, port, { punkt: { x: params.x, y: params.y }, tilslut: true });   // #106: elementet under punktet
      try {
        klik = await debuggerClick(tab.id, params.x, params.y);
      } catch (e) {
        // Samme regel som click (Astra, tredje runde): er museknappen sendt, kan klikket vaere landet -
        // og en kastet fejl mister markeringen over forbindelsen.
        if (e?.trykSendt) {
          return {
            ok: false, error: e.message, maybe_landed: true, clicked_at: { x: params.x, y: params.y },
            note: 'The mouse click was sent, but the debugger failed afterwards. The click MAY have landed, ' +
                  'so it is not repeated. Check the page before clicking again.',
          };
        }
        throw e;
      }
      return {
        clicked_at: { x: params.x, y: params.y },
        ...(klik || {}),
        // Samme som click: vaerktoejets egen dom og et unknown klik staar sidst, saa siden ikke kan overskrive dem.
        ok: klikLandede(klik),
        ...(uvisVurdering(klik) || {}),
      };
    }

    case 'reattach_debugger': {
      // Ghost-attach recovery without full extension reload: force detach + fresh attach.
      const tab = await getSessionTab(port);
      // R109 (Opus 2e): en kendt, aaben boks kan ikke besvares af vaerktoejerne efter frakoblingen (Chrome viser den ikke
      // til en ny debugger, maalt F7) - svaret siger det.
      const staaende = staaendeBoks(tab.id);
      if (staaende && !dialogFaner.get(tab.id)?.udestaaende.size) {   // an earlier answer Chrome never confirmed blocks a new one: then let go
        return { ok: false, error: 'dialog-open', sent: false, tab_id: tab.id, ...dialogFelter(staaende),
          note: 'A JavaScript dialog is open on this tab, so the debugger was not reattached: that would remove the only way to answer it. ' +
            DIALOG_AABEN_RAAD };
      }
      const kendtBoks = dialogFaner.get(tab.id)?.boks || null;
      optFrakoblet(tab.id);   // #133 (review F3): en optagelse af fanen slutter (debugger-detached), som beskrivelsen siger
      try { await chrome.debugger.detach({ tabId: tab.id }); } catch {}
      // R108 (Astra 4): Chrome sender intet onDetach for vores egen frakobling, saa dialogtilstanden ugyldiggoeres her.
      debuggerAttached.delete(tab.id);
      netAfbryd(tab.id, 'the debugger was reattached');   // #134: Network er slukket med den gamle forbindelse
      emuFrakoblet(tab.id);   // #132: saettes paa igen af tilkoblingen lige herunder
      dialogFaneMistet(tab.id, false);
      await new Promise(r => setTimeout(r, 150));
      await debuggerAttach(tab.id);
      return { ok: true, reattached: true, tab_id: tab.id,
        ...(kendtBoks ? { warning: `A ${kendtBoks.type} dialog was open on this tab. After reattaching, the tools cannot ` +
          'answer it (Chrome does not show it to the new debugger): navigate and handle_dialog will answer tab-not-responding ' +
          'until it is gone. Ask the user (browser_ask_user) to answer it in Chrome.' } : {}) };
    }

    case 'hover': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      let el = await resolveElement(tab.id, params.selector);
      if (!el) return await ikkeFundet(tab.id, params.selector);
      // R66 (Opus, maalt i Chrome): hover klikker ikke en kontrol inde i maalet (en menu-li med sit link, et kort med et
      // billedlink) - mouseover og :hover gaelder ogsaa maalet. Kun noget foran maalet er en daekning.
      if (el.covered && !el.covered.inside) return daekketSvar(params.selector, el);   // R57: musen ville ramme det der ligger oeverst
      await debuggerAttach(tab.id);
      await omridsVis(kald, tab.id, port, { rekt: el.rekt });   // #106
      // ANTAGET 13/9 af Fable, MAALT 18/9 i flow-spaerren: Blink fyrer `mouseover` KUN naar
      // elementet under markoeren SKIFTER. Hover to gange paa det samme, eller klik og hover
      // saa det samme, og anden gang giver kun `mousemove`. Beviset lyttede kun paa mouseover,
      // saa en helt almindelig raekkefoelge svarede "ikke leveret" - et falsk NEJ, som faar
      // agenten til at skifte fane og proeve igen paa noget der virkede.
      // R64: vagten binder haendelserne til maalet; kan den ikke armeres, bruges fanebeviset som foer.
      const vagtH = await armerMaalVagt(tab.id, el.x, el.y, VAGT_HOVER, (params.duration || 500) + 10000, true);
      if (vagtH && vagtH.daekket) { await debuggerDetach(tab.id); return vagtSvar(params.selector, el, { blokeret: vagtH.daekket, foerSendt: true, hover: true }); }
      if (vagtH && vagtH.vaek) { await debuggerDetach(tab.id); return vaekSvar(params.selector, el); }
      const hoverBevis = vagtH && vagtH.armet ? null : await armerHaendelsesBevis(tab.id, ['mouseover', 'mousemove']).catch(() => null);
      let vagtLaest = null;
      try {
        await cdpSend(tab.id, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved', x: el.x, y: el.y,
        });
        // Hold hover for duration (default 500ms) so menus/tooltips appear
        await new Promise(r => setTimeout(r, params.duration || 500));
        if (vagtH && vagtH.armet) vagtLaest = await laesMaalVagt(tab.id, el.x, el.y);
      } finally {
        if (vagtH && vagtH.armet && !vagtLaest) await laesMaalVagt(tab.id);   // R65: aldrig en efterladt vagt
        await debuggerDetach(tab.id);
      }
      const hb = vagtH && vagtH.armet ? vagtBevis(vagtLaest, ['mouseover', 'mousemove'])
        : hoverBevis ? await laesHaendelsesBevis(tab.id, hoverBevis) : { landed: null };
      if (hb.blokeret) return vagtSvar(params.selector, el, { ...hb, hover: true });
      return haendelsesSvar(hb, 'hover-not-delivered', { tag: el.tag, text: el.text });
    }

    case 'select_option': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');

      // `value` og `label` accepteres som alias for `option`. Uden dem gav et forkert
      // navn "undefined" som soegetekst — og vaerktoejet svarede alligevel ok:true.
      const oensket = params.option ?? params.value ?? params.label;
      if (typeof oensket !== 'string' || !oensket) {
        return { ok: false, error: 'Missing `option` (the text or the value of the choice to select).' };
      }

      // Strategy: handle native <select> and custom dropdowns differently
      const v = await selectVaelger(tab.id, params.selector);
      const isNativeSelect = v.css !== null && await debuggerEval(tab.id, `
        (function() {
          const el = document.querySelector(${JSON.stringify(v.css)});
          return el?.tagName === 'SELECT';
        })()
      `);

      if (isNativeSelect) try {
        // MAALT 21/8: her blev resultatet af evalueringen — `return !!opt` — kastet vaek,
        // og handleren svarede ubetinget ok:true. Blev muligheden ikke fundet, skete der
        // INTET, og svaret sagde stadig at det var lykkedes. Samme fejlklasse som klikket
        // der svarede ok:true uden at siden reagerede. Nu laeses svaret, og der laeses
        // TILBAGE fra feltet bagefter, saa "valgt" betyder at vaerdien faktisk staar der.
        // MAALT 8/9 paa forbrugeragenten.dk/penge-tilbage: her laa en anden fejl af samme
        // familie. Vagten laeste `sel.value` SYNKRONT lige efter dispatch og kaldte enhver
        // afvigelse "rullet tilbage". Men et React-styret felt der ARBEJDER ser praecis
        // saadan ud: onChange koerer, komponenten gemmer valget et andet sted og nulstiller
        // sin egen `value`. Vi maalte altsaa succes som fiasko — og sagde ok:false om et
        // valg der faktisk landede (chippen "Norlys Energi ×" stod paa siden bagefter).
        //
        // Det er den omvendte udgave af issue #19, og rettelsen er den samme som issuet
        // beder om: maal EFFEKTEN, ikke feltet. Aendrede resten af siden sig, gjorde
        // komponenten sit arbejde — uanset hvad feltet staar paa nu.
        // FUNDET 17/9 af Hronom paa issue #19: her stod tekstens LAENGDE som bevis. To fejl faldt ud
        // af det. Et accepteret valg hvis label skifter "Alfa" -> "Beta" er lige saa langt, saa
        // aftrykket var identisk og svaret blev "rullet tilbage". Og en urelateret status der gik
        // 9 -> 10 aendrede laengden, saa svaret blev "valget landede". Hash lukker den foerste.
        const aftryk = `(function(el){
          const t = el.form ? el.form.innerText : document.body.innerText;
          let h = 2166136261;
          for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); }
          return el.options.length + '|' + (h >>> 0);
        })(document.querySelector(${JSON.stringify(v.css)}))`;

        await omridsVis(kald, tab.id, port, { css: v.css, tilslut: true });   // #106
        const valg = await debuggerEval(tab.id, `
          (function() {
            const sel = document.querySelector(${JSON.stringify(v.css)});
            if (!sel) return JSON.stringify({ found: false, error: 'select not found' });
            const oensket = ${JSON.stringify(oensket)};
            const opt = Array.from(sel.options).find(o => o.value === oensket)
                     || Array.from(sel.options).find(o => o.text.trim() === oensket)
                     || Array.from(sel.options).find(o => o.text.includes(oensket));
            if (!opt) {
              return JSON.stringify({ found: false, error: 'No option matched: ' + oensket,
                available: Array.from(sel.options).map(o => o.text.trim()).slice(0, 25) });
            }
            const foer = ${aftryk};
            // MAALT 19/9 i aerligheds-selen: her tabte vi mod Playwright paa et STYRET select.
            // En komponent der laegger en value-saetter paa INSTANSEN (ikke React - det var vores egen
            // fixtur, trukket tilbage 21/9 paa /learn/tools-that-lie) kan rulle en naiv tilskrivning tilbage, saa
            // \`sel.value = x\` skriver den gamle vaerdi igen og komponenten hoerer aldrig noget.
            // Prototypens saetter gaar uden om instansen og har praecis samme betydning.
            // ⛔ Vi vidste det allerede: fem andre steder i denne fil saetter vaerdier netop saadan
            // (fill, clear, set_date, combobox). select_option var det eneste sted uden grebet - en forsigtighed.
            // Prototypen hentes fra elementet, ikke fra et globalt navn: udtrykket koeres ogsaa
            // i kontekster hvor HTMLSelectElement ikke findes, og der skal det falde tilbage - ikke kaste.
            const saetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(sel) || {}, 'value')?.set;
            if (saetter) saetter.call(sel, opt.value); else sel.value = opt.value;
            sel.dispatchEvent(new Event('input', { bubbles: true }));
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return JSON.stringify({ found: true, wanted: opt.value, actual: sel.value, text: opt.text.trim(), foer });
          })()
        `);
        let r; try { r = JSON.parse(valg); } catch { r = null; }
        if (!r) return { ok: false, type: 'native_select', error: 'Could not read the result of the selection' };
        if (!r.found) return { ok: false, type: 'native_select', error: r.error, available: r.available };

        if (r.actual === r.wanted) return { ok: true, type: 'native_select', selected: r.text, value: r.actual };

        // Feltet holder ikke vaerdien. Giv rammen tid til at gen-rendere, og se saa efter
        // om NOGET andet aendrede sig. Gjorde det det, blev valget taget imod.
        // MAALT 28/9 paa Railway (backlog 1.30.2 #11): ét kig efter 150 ms kaldte et valg «rullet tilbage»,
        // som siden gemte asynkront - en frisk indlaesning viste det gemt. Derfor kigges der igen i op til
        // ~2,2 s og stoppes ved foerste tegn (vaerdien staar der, eller siden aendrede sig). Et felt der
        // VIRKELIG afviser valget, koster de 2,2 s og er stadig «rullet tilbage».
        const laesEfter = async () => {
          const efter = await debuggerEval(tab.id, `
            (function() {
              const sel = document.querySelector(${JSON.stringify(v.css)});
              if (!sel) return JSON.stringify({ value: null, aftryk: null });
              return JSON.stringify({ value: sel.value, aftryk: ${aftryk} });
            })()
          `);
          try { return JSON.parse(efter); } catch { return null; }
        };
        let e = null;
        for (const vent of [150, 250, 400, 600, 800]) {
          await new Promise((res) => setTimeout(res, vent));
          e = await laesEfter();
          if (!e || !e.aftryk || !r.foer || e.value === r.wanted || e.aftryk !== r.foer) break;
        }

        if (e && e.value === r.wanted) {
          return { ok: true, type: 'native_select', selected: r.text, value: e.value };
        }
        // En bedre hash lukker IKKE det andet hul: en urelateret aendring paa siden ser stadig ud
        // som en reaktion. Derfor er det her det TREDJE udfald og ikke et selvsikkert ja - samme
        // regel som den custom-gren der ligger 40 linjer nede, og samme ordforraad som resten af
        // klassen. Hronom bad selv om praecis det: "a distinct unverified outcome".
        if (e && e.aftryk && r.foer && e.aftryk !== r.foer) {
          const unknown = uvisVurdering({ landed: null, unverified: true },
            'The selection was sent, and the page changed - but the change does not prove it WAS the selection: ' +
            'something else on the page may have moved at the same time. A controlled component can also reset ' +
            'the field and store the selection elsewhere, which is correct behaviour. Read the page instead of selecting again.');
          return {
            ok: true, type: 'native_select', landed: null, selected: r.text, value: e.value, ...unknown,
            note: `The field reset itself to "${e.value}", and the page changed - but the change ` +
                  'does not prove it was the selection. ' + unknown.note,
          };
        }
        // Kunne aftrykket slet ikke laeses, er det ogsaa unknown. Her stod et haardt "rullet tilbage".
        if (!e || !e.aftryk || !r.foer) {
          const unknown = uvisVurdering({ landed: null, unverified: true });
          return { ok: true, type: 'native_select', landed: null, selected: r.text,
                   value: e ? e.value: r.actual, ...unknown };
        }
        return { ok: false, type: 'native_select', landed: false,
          error: `The selection was rolled back: set "${r.wanted}", the field is on "${e ? e.value: r.actual}", ` +
                 'and nothing else on the page changed.' };
      } finally { await fjernFilMaerke(tab.id, v); }

      // Custom dropdown (Angular Material, React Select, etc.)
      // Step 1: Click the trigger to open
      let trigger = await resolveElement(tab.id, params.selector);
      if (!trigger) return { ok: false, error: 'Dropdown trigger not found: ' + params.selector };
      // R61 (Opus, maalt i Chrome): select_option klikkede paa overlayet og svarede selected.
      if (trigger.covered) return daekketSvar(params.selector, trigger);
      // #106 (P1): maales igen efter fremhaevningens pause, som i click.
      if (await omridsVis(kald, tab.id, port, { rekt: trigger.rekt, klik: { x: trigger.x, y: trigger.y }, tilslut: true })) {   // #106
        trigger = await resolveElement(tab.id, params.selector);
        if (!trigger) return { ok: false, error: 'Dropdown trigger not found: ' + params.selector };
        if (trigger.covered) return daekketSvar(params.selector, trigger);
      }
      const udloeserKlik = await debuggerClick(tab.id, trigger.x, trigger.y, true);
      // R66 (Opus, maalt i Chrome): en dropdown, der aabner paa mousedown med en usynlig backdrop (MUI), fik slippet paa
      // backdroppen, og svaret var covered, mens listen stod aaben. Naaede trykket udloeseren, fortsaettes til valget.
      // R67 (Astra, maalt i model): `delvis` betoed kun, at trykket passerede window - en lytter kunne have stoppet det foer
      // udloeseren. Videre gaar det nu kun, naar trykket NAAEDE udloeseren.
      const udloeserDelvis = !!(udloeserKlik && udloeserKlik.blokeret && udloeserKlik.delvis && udloeserKlik.trykNaaet);
      if (udloeserKlik && udloeserKlik.blokeret && !udloeserDelvis) return vagtSvar(params.selector, trigger, udloeserKlik);
      if (udloeserKlik && udloeserKlik.fremmedRamme) return vagtSvar(params.selector, trigger, { blokeret: udloeserKlik.fremmedRamme, iFremmedRamme: true, trykNaaet: udloeserKlik.trykNaaet });
      if (udloeserKlik && udloeserKlik.vaek) return vaekSvar(params.selector, trigger);
      if (udloeserKlik && udloeserKlik.ikkeArmeret) return ikkeArmeretSvar(params.selector, trigger);
      // R68 (Opus, maalt i Chrome): et udloeserklik, der aabnede en dialog, gik videre til at lede efter valget paa den
      // frosne side og endte efter 19 s i en bar CDP-fejl - efter at handlingen var sket. Nu stoppes der straks.
      if (udloeserKlik && udloeserKlik.dialog) {
        return { ok: false, error: 'A dialog opened when the dropdown was clicked, so no option was looked for.', trigger_clicked: true,
          landed: null, maybe_landed: true, note: (uvisVurdering(udloeserKlik) || {}).note };
      }
      // R68 (Astra, maalt i model): udloeserens tryk blev stoppet (af en lytter foer eller efter vagten), svaret var uvist og
      // ikke blokeret - og vaerktoejet klikkede alligevel et valg. Naaede trykket ikke udloeseren, aabnes intet valg.
      // R69 (Astra, maalt i model): et svar UDEN trykNaaet (vagten var vaek, efterkontrollen fejlede eller gav intet) gik
      // stadig videre. Videre kraever nu positivt bevis: trykket naaede udloeseren, eller klikket landede.
      if (udloeserKlik && !udloeserKlik.trykNaaet && !klikLandede(udloeserKlik)) {
        return { ok: false, error: udloeserKlik.trykNaaet === false ? 'The click on the dropdown did not reach it, so no option was clicked.'
          : 'Whether the click on the dropdown reached it cannot be told, so no option was clicked.', landed: udloeserKlik.landed === false ? false : null,
          ...(uvisVurdering(udloeserKlik) || {}) };
      }

      // Step 2: Wait for options to appear
      await new Promise(r => setTimeout(r, params.wait || 300));

      // Step 3: Find and click the option by text
      const option = await resolveElement(tab.id, `text=${oensket}`);
      if (!option) {
        return { ok: false, error: 'Option not found: ' + oensket,
          ...(udloeserDelvis ? { trigger_clicked: true, maybe_landed: true,
            note: 'The trigger was pressed, but the page moved the rest of the click elsewhere, and the option was not found; the list may still be open.' }
            // R67 (Opus, maalt i Chrome): et uvist udloeserklik (fx et slip, der udfoerte noget andet) forsvandt i et bart nej.
            : udloeserKlik && udloeserKlik.landed === null ? { trigger_clicked: true, landed: null, maybe_landed: true,
              note: 'The click on the dropdown may have done something else: ' + ((uvisVurdering(udloeserKlik) || {}).note || 'it was not confirmed.') }
            // R68 (Astra): ogsaa et udloeserklik, der landede, siges - listen kan staa aaben.
            : { trigger_clicked: true, note: 'The dropdown was clicked, but the option was not found; the list may still be open.' }) };
      }
      // R64 (Astra, maalt i model): kun udloeseren blev tjekket for daekning - et valg under en fremmed knap blev klikket, og
      // svaret sagde selected. Valget tjekkes nu ogsaa; udloeseren ER klikket, saa svaret siger at listen kan staa aaben.
      if (option.covered) {
        const svar = daekketSvar(`text=${oensket}`, option);
        svar.note = 'The dropdown was opened, but its option is covered: ' + svar.note + ' The list may still be open.';
        return { ...svar, trigger_clicked: true };
      }
      await omridsVis(kald, tab.id, port, { rekt: option.rekt });   // #106: omridset flytter til valget
      const valgKlik = await debuggerClick(tab.id, option.x, option.y, true);
      if (valgKlik && valgKlik.vaek) return { ...vaekSvar(`text=${oensket}`, option), trigger_clicked: true };
      // R71 (Astra): udloeseren ER klikket - noten maa ikke sige, at intet blev gjort.
      if (valgKlik && valgKlik.ikkeArmeret) return { ...ikkeArmeretSvar(`text=${oensket}`, option), trigger_clicked: true,
        note: 'The dropdown was clicked, but the click on the option could not be checked in the page, so it was not sent; the list may still be open. Check the state before trying again.' };
      if (valgKlik && valgKlik.fremmedRamme) return { ...vagtSvar(`text=${oensket}`, option, { blokeret: valgKlik.fremmedRamme, iFremmedRamme: true, trykNaaet: valgKlik.trykNaaet }), trigger_clicked: true };
      if (valgKlik && valgKlik.blokeret) {
        const svar = vagtSvar(`text=${oensket}`, option, valgKlik);
        svar.note = 'The dropdown was opened, but its option is covered: ' + svar.note + ' The list may still be open.';
        return { ...svar, trigger_clicked: true };
      }

      // MAALT 22/8 ved review: aerlighedsfixet blev kun anvendt paa native-grenen
      // ovenfor. Her stod stadig `return { ok: true }` ubetinget, selv om resultatet
      // af klikket var beregnet og smidt vaek — praecis den fejl der blev lukket to
      // gange andre steder samme dag. En brugerdefineret dropdown hvor klikket ikke
      // blev taget imod, meldte altsaa stadig succes.
      // MAALT 22/8 (tredje gang samme fejlklasse): `ok: true` stod hardkodet, og `landed`
      // blev blot spredt ind ved siden af. En dropdown hvor klikket ikke blev taget imod
      // svarede altsaa {ok:true, landed:false} — og agenten laeser ok. Beskrivelsen lover
      // ordret "it never reports success without the field actually changing".
      return {
        ...(valgKlik || {}),
        ok: klikLandede(valgKlik),
        type: 'custom_dropdown',
        selected: oensket,
        // MAALT 12/9 af Astra: her stod fejlteksten paa ALT der ikke var bevist landet - ogsaa naar koden lige havde
        // regnet ud at den IKKE ved det. En skarp benaegtelse oven paa en uvished er mindre aerlig end ingen tekst.
        ...(uvisVurdering(valgKlik)
          || (!klikLandede(valgKlik)
            ? { error: 'The click on the option was not accepted by the page: ' + oensket }
            : {})),
      };
    }

    case 'handle_dialog': {
      // R175 (Astra, MAALT): bindingen gjaldt fra efter faneopslaget - en genindlaesning, mens det foerste opslag ventede, og et
      // skift vaek og tilbage, mens Page.enable ventede, slap igennem. Fanens dokumentgeneration tages nu FOER foerste ventetid,
      // og sessionens skifttaeller skal vaere uaendret, naar der armeres eller svares.
      // R176 (Astra, MAALT): skifttaelleren og «den kendte boks» blev ogsaa taget efter opslaget - et skift vaek og tilbage under
      // det foerste opslag, og en ny sides boks, der kom imens, slap igennem. Alt tages nu foer foerste ventetid.
      const sessFoer = getSession(port);
      const aktivFoer = sessFoer.activeTabId;
      const genFoer = aktivFoer != null ? (dialogFaner.get(aktivFoer)?.dokGen || 0) : null;
      const kendtFoer = aktivFoer != null ? (dialogFaner.get(aktivFoer)?.boks || null) : null;
      const skiftFoer = sessFoer.skiftNr || 0;
      const tab = await getSessionTab(port);
      // Har opslaget selv valgt fanen (ingen aktiv fane foer kaldet), er dets eget skift ikke et skift under kaldet.
      const skiftEfterOpslag = tab.id === aktivFoer ? skiftFoer : (sessFoer.skiftNr || 0);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      const action = params.action === 'dismiss' ? 'dismiss' : 'accept';
      // #90 (1.36): uden et gyldigt action besvares kun en alert (og «Leave site?» med leave_page: true) - aldrig en confirm/prompt.
      const valgt = params.action === 'accept' || params.action === 'dismiss';
      const promptText = params.text || '';
      const vent = params.wait === true;              // gammel, blokerende adfaerd
      // 1.33 (privat rapport 4.2): 60 s uden loft blev til 10 s som standard og hoejst 30 s. En armering er til klikket lige
      // efter - ikke en staaende regel paa fanen.
      const oensket = Number(params.timeout) > 0 ? Number(params.timeout) : DIALOG_ARMERING.standard;
      const levetid = Math.min(oensket, DIALOG_ARMERING.loft);
      const forlad = params.leave_page === true;
      const s = dialogFane(tab.id);
      // R174 (Astra, MAALT): et nyt dokument, der aabnede en confirm, mens dette kald ventede paa tilknytning og port, blev
      // besvaret direkte med accept. Dokumentgenerationen fra kaldets start afgoer: er den skiftet, svares og armeres der ikke.
      const startGen = tab.id === aktivFoer ? genFoer : (s.dokGen || 0);
      const fanenSkiftet = () => (sessFoer.skiftNr || 0) !== skiftEfterOpslag;
      const sideSkiftet = () => (s.dokGen || 0) !== startGen || fanenSkiftet();
      const sideSvar = (nu) => (fanenSkiftet()
        ? { ok: false, error: 'session-changed', armed: false,
            note: 'The session\'s active tab changed while this call waited (another call switched tabs), so nothing was ' +
              'answered or armed. Check the tabs with browser_list_tabs, then arm again right before the action that opens the dialog.' }
        : { ok: false, error: 'page-changed', armed: false, url: nu ? nu.url : null,
            note: 'The page in this tab changed while this call waited, so nothing was answered or armed. Read the tab, then ' +
              'arm again right before the action that opens the dialog.' });
      const foerKendt = tab.id === aktivFoer ? kendtFoer : null;   // en boks, der stod aaben, da kaldet kom, hoerer til siden, agenten saa
      const svarAaben = (boks) => (boks !== foerKendt && sideSkiftet() ? sideSvar(null) : besvarAabenBoks(tab.id, boks, action, promptText, forlad, valgt));

      // #69 (1.30.3): en SET boks, der staar aaben, besvares straks gennem koordinatoren - uden Page.enable, som haenger,
      // mens en boks staar aaben (maalt F4). Dommen kommer fra Closed.
      if (s.boks) return await svarAaben(s.boks);

      await debuggerAttach(tab.id);
      // R108 (Astra 5): en boks, koordinatoren saa aabne under tilknytningen, besvares nu - porten ville haenge bag den.
      if (s.boks) return await svarAaben(s.boks);
      // #69 (MAALT 13/10 i headless Chrome): staar en boks allerede aaben, svarer fanen ikke, og her kom Chromes noegne
      // «CDP did not respond within 8000 ms: Page.enable». En boks, der kom frem foer nogen lyttede, kan ikke besvares
      // gennem CDP - svaret siger det, og hvad der kan goeres.
      let portFejl = null;
      try {
        // 1.30.3: samme port som navigate - Page.enable inden for NAV_FRISTER.port, ellers svarer fanen ikke.
        const r = await venteMedFrist(cdpSend(tab.id, 'Page.enable', {}), NAV_FRISTER.port);
        if (r === FRIST_UDLOEB) throw cdpFristFejl(`CDP did not respond within ${NAV_FRISTER.port} ms: Page.enable`);
      } catch (e) {
        if (!erCdpFrist(e)) throw e;
        portFejl = e;
      }
      // R108 (Astra 5): ogsaa naar porten loeb ud - en boks, der blev kendt imens, er grunden, og den kan besvares.
      if (portFejl && s.boks) return await svarAaben(s.boks);
      if (portFejl) {
        const e = portFejl;
        // R174 (Opus, MAALT i Chrome 155): raadet her sagde, at browser_close_tab springer prompten over. Det holder for en alert
        // og en confirm, men mens «Leave site?» staar aaben, lukker Chrome ikke fanen.
        return { ok: false, error: 'tab-not-responding', detail: e.message,
          note: 'Chrome did not answer on this tab. A common cause is a dialog that is already open - an alert, a confirm or ' +
                'a "Leave site?" prompt that appeared before anything was listening. Such a dialog cannot be answered from ' +
                'here: ask the user to answer it in Chrome. An alert or a confirm also goes away if the tab is closed with ' +
                'browser_close_tab (anything unsaved on the page is lost); while "Leave site?" is open, Chrome does not close ' +
                'the tab. Next time, arm browser_handle_dialog before the action that opens it.' };
      }
      // R176 (Opus): armeringen bindes til hovedrammens dokument (loaderId), se loaderTjek.
      const loader = await hovedLoader(tab.id);
      // Astra R107 (maalt i model): en boks, der aabnede, mens Page.enable ventede, gav armed:true med 0 svar. Tilstanden
      // tjekkes derfor IGEN efter porten, foer der armeres.
      if (s.boks) return await svarAaben(s.boks);
      // R173 (Astra): et nyt dokument, mens tilknytningen og porten ventede, ses ikke af afvaebningen (der var intet at
      // afvaebne). Skiftede adressen imens, armeres der ikke.
      const nu = await chrome.tabs.get(tab.id).catch(() => null);
      const uden = (u) => String(u || '').split('#')[0];
      if (!nu || uden(nu.url) !== uden(tab.url) || sideSkiftet()) return sideSvar(nu);
      afvaebnDialog(tab.id, 'a new arming took over this tab');   // kun én ad gangen

      let opfyld;
      const svar = new Promise((resolve) => { opfyld = resolve; });
      const timer = setTimeout(() => {
        afvaebnDialog(tab.id);
        opfyld({ ok: false, error: `No dialog appeared within ${levetid} ms` });
      }, levetid);

      // Koordinatoren forbruger armeringen, naar boksen aabner, og opfylder loeftet, naar Chrome melder boksen lukket.
      // #90: udenAction - armeringen svarer ikke en confirm eller prompt (se dialogKoordinator).
      armeredeDialoger.set(tab.id, { timer, action, accept: action === 'accept', text: promptText, leave: forlad,
        udloeb: Date.now() + levetid, opfyld, loader, udenAction: !valgt });
      dialogLoefter.set(tab.id, svar);

      if (vent) return await svar;

      // Armeret. Debuggeren bliver siddende — frakobler vi her, doer lytteren med den.
      return {
        ok: true,
        armed: true,
        action,
        expires_in_ms: levetid,
        ...(oensket > levetid ? { timeout_capped_from: oensket } : {}),
        ...(action === 'accept' ? { leave_page: forlad } : {}),
        ...(!valgt ? { action_required_for: ['confirm', 'prompt'] } : {}),
        note: (!valgt
          ? `No action was given, so only the next alert${forlad ? ' or "Leave site?"' : ''} on this tab is accepted ` +
            'automatically. A confirm or prompt is not answered: to have it answered, arm again with action "accept" or ' +
            '"dismiss" before the click (ask the user first, with browser_ask_user, when the choice matters - for example ' +
            '"Delete this item?"). One that opens anyway stays open until browser_handle_dialog is called with an action, and this ' +
            `arming is dropped, so an alert${forlad ? ' or "Leave site?"' : ''} after it is not answered either. ` +
            (forlad ? '' : 'A "Leave site?" is not answered either. ')
          : action === 'accept' && !forlad
          ? 'The next alert, confirm or prompt on this tab is accepted automatically. A "Leave site?" is not: the page may ' +
            'hold unsaved work, so ask the user (browser_ask_user) and arm again with leave_page: true if they agree. '
          : 'The next dialog on this tab is handled automatically. ') +
          (oensket > levetid ? `The arming lasts at most ${DIALOG_ARMERING.loft} ms. ` : '') + 'Now click whatever opens it.',
      };
    }

    case 'wait_for_network': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
      const urlPattern = params.url_pattern || '';
      const timeout = params.timeout || 15000;
      const netFrister = netvaerkFrister();
      const budgetSlut = Date.now() + netFrister.budgetMs;

      await debuggerAttach(tab.id);
      netVenter.set(tab.id, (netVenter.get(tab.id) || 0) + 1);   // #134: en optagelse, der udloeber imens, slukker ikke Network under os
      try {
        await cdpSend(tab.id, 'Network.enable', {});

        const result = await new Promise((resolve) => {
          const timer = setTimeout(() => {
            chrome.debugger.onEvent.removeListener(listener);
            resolve({ ok: false, error: 'No matching request within timeout' });
          }, timeout);

          // The method is only in requestWillBeSent; a request sent before this call started is never seen there.
          const metoder = new Map();
          const metodeFelter = (id) => metoder.has(id) ? { method: metoder.get(id) }
            : { method: null, method_note: 'Method unknown: the request was sent before this call started listening. To see methods, use browser_network (action "start") before the action.' };

          const listener = (source, method, eventParams) => {
            if (source.tabId !== tab.id) return;

            if (method === 'Network.requestWillBeSent') {
              const m = eventParams.request?.method;
              if (typeof m === 'string' && m) {
                metoder.set(eventParams.requestId, m.slice(0, 20));
                if (metoder.size > 1000) metoder.delete(metoder.keys().next().value);
              }
              return;
            }

            if (method === 'Network.responseReceived' && eventParams.type !== 'Preflight') {
              const url = eventParams.response?.url || '';
              const status = eventParams.response?.status;
              // Match by pattern (substring match) or return any if no pattern
              if (!urlPattern || url.includes(urlPattern)) {
                chrome.debugger.onEvent.removeListener(listener);
                clearTimeout(timer);
                // Try to get response body - kun inden for vaerktoejets budget (netvaerkBudgetMs). Naar den ikke frem, er
                // svaret body:null som i 1.29.0, i stedet for at serverens 30 s loeber ud.
                const bodyKald = cdpSend(tab.id, 'Network.getResponseBody', { requestId: eventParams.requestId });
                bodyKald.catch(() => {});
                let bodyUr;
                Promise.race([
                  bodyKald,
                  new Promise((ok) => {
                    const bodyFrist = Math.min(netFrister.bodyMaxMs, Math.max(netFrister.bodyMinMs, budgetSlut - Date.now()));
                    bodyUr = setTimeout(() => ok(null), bodyFrist);
                  }),
                ]).finally(() => clearTimeout(bodyUr)).then(bodyResult => {
                  // 1.35 (#134, to reviews): svaret renses som i browser_network. Det er dette vaerktoej, der kaldes efter hvert
                  // klik, saa det er her, en token i et svar ellers havner i samtalen ved et uheld.
                  let body = null, bodyNote;
                  if (typeof bodyResult?.body === 'string' && bodyResult.body) {
                    // Binaert indhold vises ikke (det kan ikke renses: base64 af {"access_token":…} ville komme raat ud), som i browser_network.
                    if (bodyResult.base64Encoded) bodyNote = `Binary content (${bodyResult.body.length} base64 characters), not shown.`;
                    else {
                      const renset = netRensTekst(bodyResult.body, eventParams.response?.mimeType || '', status);
                      if (renset.forStor) bodyNote = `The body is ${renset.forStor} characters, more than this tool reads (${NET_LOFT.bodyRaaMaks}); it is not shown.`;
                      else body = renset.tekst.substring(0, 5000) || null;
                    }
                  }
                  resolve({
                    ok: true,
                    url: netRensUrl(url),
                    status,
                    ...metodeFelter(eventParams.requestId),
                    body,
                    ...(bodyNote ? { body_note: bodyNote } : {}),
                    note: 'Secret-looking values in the URL and the body are shown as REDACTED (the same rules as browser_network: by name and shape).',
                  });
                }).catch(() => {
                  resolve({
                    ok: true,
                    url: netRensUrl(url),
                    status,
                    ...metodeFelter(eventParams.requestId),
                    body: null,
                  });
                });
              }
            }
          };
          chrome.debugger.onEvent.addListener(listener);
        });

        // #134: koerer browser_network paa fanen, lever dens optagelse af Network-domaenet - det slukkes ikke her.
        if (!netIBrug(tab.id) && netVenter.get(tab.id) === 1) await cdpSend(tab.id, 'Network.disable', {});
        return result;
      } finally {
        const tilbage = (netVenter.get(tab.id) || 1) - 1;
        if (tilbage > 0) netVenter.set(tab.id, tilbage); else netVenter.delete(tab.id);
        await debuggerDetach(tab.id);
      }
    }

    case 'emulate': {
      // #132 (1.35): se emuleringsblokken ved EMU_FORVALG. Kun sessionens egen fane.
      await emuleringKlar;
      const SLUT = 'It stays on this tab until reset: true, until the tab closes, until this chat\'s connection ends, or until the user stops all agents.';
      const session = getSession(port);
      const ingenParametre = !['preset', 'width', 'height', 'device_scale_factor', 'mobile', 'touch', 'user_agent', 'color_scheme'].some((k) => params[k] != null);
      if (params.reset != null && typeof params.reset !== 'boolean') return { ok: false, error: 'invalid-value', field: 'reset', note: 'reset is true or false.' };
      if (params.reset === true || ingenParametre) {
        // Status og nulstilling slaar ikke fanen op (det kan oprette en tom fane): de gaelder sessionens aktive fane, som den er
        // - og er der ingen aktiv fane, alle sessionens faner med en emulering.
        const tabId = session.activeTabId != null && session.tabIds.has(session.activeTabId) ? session.activeTabId : null;
        const andre = tabId != null ? [] : [...session.tabIds].filter((id) => emulering.has(id));
        const uryddede = tabId != null ? [] : [...session.tabIds].filter((id) => emuUryddet.has(id) && !emulering.has(id));
        if (params.reset === true) {
          if (!ingenParametre) return { ok: false, error: 'invalid-value', field: 'reset', note: 'reset: true stands alone: call once to clear, then again with the new emulation.' };
          if (tabId == null) {
            const ryddet = [], nej = [];
            for (const id of [...andre, ...uryddede]) {
              const f = [];
              await emuRyd(id, true, true, f);
              if (f.length) { emuUryddet.add(id); nej.push(id); } else { emuUryddet.delete(id); ryddet.push(id); }
            }
            const felter = { tab_id: null, emulating: null, was_emulating: ryddet.length + nej.length > 0, ...(ryddet.length ? { cleared_tabs: ryddet } : {}) };
            if (nej.length) {
              return { ok: false, error: 'emulation-failed', ...felter, not_cleared_tabs: nej,
                note: `No tab is active, and Chrome did not accept clearing tab ${nej.join(' and ')}. The page may still be emulated: call reset again, or close the tab.` };
            }
            return { ok: true, ...felter,
              note: ryddet.length ? `No tab is active; the emulation was cleared on tab ${ryddet.join(' and ')}. A page in the background can keep the old size until its tab is shown.` : 'This session has no active tab, and none of its tabs was being emulated.' };
          }
          const stoerrelse = emulering.get(tabId)?.width != null;
          const foer = stoerrelse ? await emuSideMaal(tabId) : null;
          const fejlet = [];
          const havde = await emuRyd(tabId, true, true, fejlet);
          const svar = { ok: true, tab_id: tabId, emulating: null, was_emulating: havde };
          const uryddet = emuUryddet.delete(tabId);
          if (!havde && !uryddet) return { ...svar, note: 'Nothing was being emulated on this tab.' };
          if (fejlet.length) {
            emuUryddet.add(tabId);
            return { ...svar, ok: false, error: 'emulation-failed', note: `Chrome did not accept clearing: ${fejlet.join(', ')}. ` +
              'The page may still be emulated: call reset again, or close the tab.' };
          }
          if (!stoerrelse) return { ...svar, note: 'The emulation was cleared.' };
          // The page's size is read back: Chrome can accept the clear while the page keeps the old size.
          let efter = await emuSideMaal(tabId);
          for (let i = 0; i < 10 && efter && foer && efter.width === foer.width && efter.height === foer.height; i++) {
            await new Promise((r) => setTimeout(r, 50));
            efter = await emuSideMaal(tabId);
          }
          if (!efter) return { ...svar, note: 'The emulation was cleared. The page\'s size could not be read back.' };
          const maal = `${efter.width}x${efter.height}`;
          return { ...svar, viewport: efter, note: foer && efter.width === foer.width && efter.height === foer.height
            ? `The emulation was cleared, but the page still reports ${maal}, as before the reset. Reload it (browser_navigate) if that is the emulated size.`
            : `The emulation was cleared: the page now reports ${maal}.` };
        }
        if (tabId == null) {
          return { ok: true, tab_id: null, emulating: null, ...(andre.length ? { emulating_tabs: andre.map((id) => ({ tab_id: id, emulating: emuUd(emulering.get(id)) })) } : {}),
            note: andre.length ? `No tab is active; tab ${andre.join(' and ')} of this session ${andre.length > 1 ? 'are' : 'is'} emulated (emulating_tabs).` : 'This session has no active tab, and none of its tabs is being emulated.' };
        }
        const nu = emuUd(emulering.get(tabId));
        return { ok: true, tab_id: tabId, emulating: nu, note: !nu && emuUryddet.has(tabId) ? 'Chrome refused the last reset, so the page may still be emulated: call reset again, or close the tab.' : !nu ? 'Nothing is being emulated on this tab. Pass a preset ("phone", "tablet", "desktop") or width and height.'
          : nu.applied === false ? 'This tab has an emulation, but it is not on right now (Chrome detached the debugger, or putting it back did not finish). It is put back by the next tool that uses the debugger on this tab (browser_navigate, browser_screenshot, browser_click …). ' + SLUT
            : 'This tab is being emulated. ' + SLUT };
      }
      const laest = emuLaes(params);
      if (laest.fejl) return laest.fejl;
      // Taellingerne laeses FOER fanen og debuggeren: trykkes Stop, eller slutter forbindelsen, mens vi venter paa dem, saettes intet.
      const genFoer = emuRydGen, sessGenFoer = session.emuRydGen || 0;
      const tab = await getSessionTab(port, false);
      if (dialogFaner.get(tab.id)?.boks) {
        return { ok: false, error: 'dialog-open', tab_id: tab.id, note: 'A JavaScript dialog is open on this tab, and the emulation was not changed. Answer it with browser_handle_dialog first.' };
      }
      await debuggerAttach(tab.id);
      const ind = { ...laest.ind, applied: true };
      const RYDDET = { ok: false, error: 'emulation-cleared', tab_id: tab.id,
        note: 'The emulation was cleared while this call was running (the user stopped all agents, or the connection ended), so this one was not kept and nothing is being emulated by it.' };
      const udfald = await emuKoe(tab.id, async () => {
        if (pausetNu || emuRydGen !== genFoer || (session.emuRydGen || 0) !== sessGenFoer) return { ryddet: true };
        // Tilstanden saettes FOER kaldene til Chrome: rydder Stop eller forbindelsens slut den imens, ser vi det bagefter - og
        // deres nulstilling staar i koeen efter os, saa den vinder i Chrome.
        emulering.set(tab.id, ind);
        emuGem();
        try {
          await emuAnvend(tab.id, ind);
        } catch (e) {
          // Halvt sat er vaerre end ikke sat: er tilstanden stadig vores, nulstilles den (et nyere kald kan ikke vaere kommet imellem).
          if (emulering.get(tab.id) === ind) { emulering.delete(tab.id); emuGem(); await emuNulstil(tab.id); }
          return { fejl: e };
        }
        return { beholdt: emulering.get(tab.id) === ind };
      });
      if (udfald.ryddet) return { ...RYDDET, emulating: null };
      if (udfald.fejl) {
        return { ok: false, error: 'emulation-failed', tab_id: tab.id, emulating: null, detail: String(udfald.fejl?.message || udfald.fejl).slice(0, 200),
          note: 'Chrome did not accept the emulation, and it was cleared again. Nothing is being emulated on this tab.' };
      }
      if (!udfald.beholdt) return { ...RYDDET, emulating: emuUd(emulering.get(tab.id)) };
      return { ok: true, tab_id: tab.id, emulating: emuUd(ind),
        note: 'The tab now shows the page this way; this call replaced any earlier emulation on it. ' + SLUT +
          (ind.user_agent ? ' The user agent is sent from the next request: reload the page (browser_navigate) to get what the site serves to it.' : '') +
          ' browser_screenshot shows the emulated view, and coordinates for browser_click_xy are in its CSS pixels.' };
    }

    case 'download': {
      // 2.5c browser_download: see dlKoer. `abort` is the server ending a download it has refused (size, disk, bad data).
      if (params && params.abort === true) return dlAfbrydKommando(params);
      return await dlKoer(port, params || {}, modtaget, vagt, kald);
    }

    case 'recording': {
      // #133 browser_recording. Serveren svarer selv paa status; her kommer start og stop (ogsaa et stop, serveren sender, naar den
      // selv har afsluttet: disk, loft, data).
      if (params.action === 'start') return await optagelseStart(port, params);
      if (params.action === 'stop') return await optagelseStop(params);
      return { ok: false, error: 'invalid-action', sent: false, note: 'action must be "start" or "stop".' };
    }

    case 'pdf': {
      // 1.35: gem siden som PDF - det, «Print → Save as PDF» giver, uden dialogen. Udvidelsen kan ikke skrive filer; den
      // sender dataene, og SERVEREN skriver dem, efter samme regler som skaermbilledets sti (arbejdsmappen, ingen links,
      // intet overskrives uden overwrite). Stien er tjekket, foer kaldet naar hertil.
      // P5 (delta-review 30/11): staar den aktive fane paa chrome://, afvises det med dens egen adresse - uden om fane-opslaget,
      // som ellers ville oprette en tom fane og svare om den.
      const sess = getSession(port);
      if (sess.activeTabId != null && sess.tabIds.has(sess.activeTabId)) {
        const aktiv = await chrome.tabs.get(sess.activeTabId).catch(() => null);
        if (aktiv && !/^(https?|file|data|blob):/i.test(aktiv.url || '')) throw new Error(`Cannot save ${String(aktiv.url || '').split(':')[0] || 'this'}: pages as PDF — navigate to a real page first`);
      }
      const tab = await getSessionTab(port, false);
      // Kun rigtige sider: ikke Chromes egne, ikke udvidelsers (heller ikke vores egen), ikke kildevisning.
      if (!/^(https?|file|data|blob):/i.test(tab.url)) {
        throw new Error(`Cannot save ${tab.url.split(':')[0]}: pages as PDF — navigate to a real page first`);
      }
      // En aaben JavaScript-boks holder siden fast: Chrome ville lade udskriften vente, til fristen loeb ud.
      if (dialogFaner.get(tab.id)?.boks) {
        return { ok: false, error: 'dialog-open', tab_id: tab.id, note: 'A JavaScript dialog is open on this tab, and no PDF was made. Answer it with browser_handle_dialog first.' };
      }
      const formatNavn = typeof params.format === 'string' ? params.format.toLowerCase() : params.format == null ? 'a4' : null;
      const papir = formatNavn != null && Object.hasOwn(PDF_PAPIR, formatNavn) ? PDF_PAPIR[formatNavn] : null;
      if (!papir) return { ok: false, error: 'invalid-format', format: String(params.format).slice(0, 20), note: 'format is "A4", "Letter", "Legal" or "A3".' };
      const skala = params.scale == null ? 1 : params.scale;
      if (typeof skala !== 'number' || !(skala >= 0.1 && skala <= 2)) return { ok: false, error: 'invalid-scale', note: 'scale is a number from 0.1 to 2 (default 1).' };
      const sider = params.page_ranges == null ? '' : String(params.page_ranges).trim();
      // Det, Chrome selv tager: 3 · 1-3 · 2- (til sidste side) · -4 (fra foerste) - adskilt af komma, hoejst 20 omraader.
      const OMRAADE = '(?:\\d{1,4}\\s*-\\s*\\d{0,4}|-\\s*\\d{1,4}|\\d{1,4})';
      if (sider && !new RegExp(`^${OMRAADE}(?:\\s*,\\s*${OMRAADE}){0,19}$`).test(sider)) {
        return { ok: false, error: 'invalid-page-ranges', note: 'page_ranges looks like "1-3", "2-" or "1, 4-6" (at most 20 ranges).' };
      }
      const liggende = params.landscape === true;
      const cdp = { printBackground: params.print_background !== false, landscape: liggende, scale: skala,
        paperWidth: papir[0], paperHeight: papir[1], preferCSSPageSize: params.prefer_css_page_size === true, transferMode: 'ReturnAsBase64' };
      if (sider) cdp.pageRanges = sider.replace(/\s+/g, '');
      const FOR_SENT = { ok: false, error: 'pdf-timeout', note: `Chrome did not finish the PDF within ${PDF_LOFT.fristMs / 1000} s, and nothing was saved. A very long page can take longer: try page_ranges.` };
      let ur;
      const svar = await Promise.race([
        cdpSend(tab.id, 'Page.printToPDF', cdp).then((r) => ({ r }), (e) => ({ e })),
        new Promise((ok) => { ur = setTimeout(() => ok({ frist: true }), PDF_LOFT.fristMs + 500); }),   // reserven, hvis kaldets egen frist ikke faldt
      ]).finally(() => clearTimeout(ur));
      if (svar.frist || (svar.e && erCdpFrist(svar.e))) return FOR_SENT;
      if (svar.e) {
        const besked = String(svar.e?.message || svar.e).slice(0, 300);
        // Chrome svarer «Page range exceeds page count», naar siderne ikke findes - det er agentens input, ikke en fejl i Chrome.
        if (/page range/i.test(besked)) return { ok: false, error: 'invalid-page-ranges', note: `Chrome refused the page ranges (${besked}), and nothing was saved.` };
        return { ok: false, error: 'pdf-failed', detail: besked, note: 'Chrome could not make a PDF of this page, and nothing was saved.' };
      }
      const data = typeof svar.r?.data === 'string' ? svar.r.data : '';
      if (!data) return { ok: false, error: 'pdf-failed', detail: 'Chrome answered without data', note: 'Chrome could not make a PDF of this page, and nothing was saved.' };
      if (data.length > PDF_LOFT.maksBase64) {
        return { ok: false, error: 'pdf-too-large', bytes: Math.floor(data.length * 3 / 4),
          note: `The PDF is about ${Math.round(data.length * 3 / 4 / 1048576)} MB, more than this tool carries (${Math.round(PDF_LOFT.maksBase64 * 3 / 4 / 1048576)} MB), and nothing was saved. Save fewer pages with page_ranges, or pass print_background: false.` };
      }
      return { ok: true, pdf: data, bytes: Math.floor(data.length * 3 / 4) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0),
        url: tab.url, title: String(tab.title || '').slice(0, 200), format: formatNavn === 'a4' ? 'A4' : formatNavn === 'a3' ? 'A3' : formatNavn[0].toUpperCase() + formatNavn.slice(1), landscape: liggende };
    }

    case 'network': {
      // #134 (1.35): se netvaerksblokken ved netvaerkFrister.
      const ejer = getSession(port);   // sessionens objekt foelger med ved en adoption; porten goer ikke
      const handling = params.action;
      if (handling === 'start') {
        const tab = await getSessionTab(port);   // sessionens egen, aktive fane - som de andre vaerktoejer
        if (tab.url.startsWith('chrome://')) throw new Error('Cannot interact with chrome:// pages');
        return await netStart(tab.id, ejer);
      }
      if (handling !== 'read' && handling !== 'stop') {
        return { ok: false, error: 'invalid-action', action: handling == null ? null : String(handling).slice(0, 40), note: 'action is "start", "read" or "stop".' };
      }
      // read og stop slaar optagelsen op, ikke fanen: det sete skal kunne laeses, ogsaa naar fanen er lukket eller endt paa
      // en chrome://-side - og et opslag maa ikke oprette en tom fane. getSessionTab is not called here: with a chrome:// active tab
      // it creates a placeholder only when the session has no tab with content and no blank tab of its own.
      const tabIdOensket = params.tab_id == null || params.tab_id === '' ? null : Number(params.tab_id);
      if (tabIdOensket != null && !Number.isInteger(tabIdOensket)) {
        return { ok: false, error: 'invalid-tab-id', note: 'tab_id is the number that action "start" answered with.' };
      }
      netRydGamle();
      const { fundet, egne } = netFind(ejer, ejer.activeTabId, tabIdOensket);
      if (fundet) return handling === 'read' ? await netLaes(fundet[0], params, ejer) : await netStop(fundet[0], ejer);
      const egneIds = egne.map(([id]) => id);
      if (handling === 'stop') {
        return { ok: true, capturing: false, tab_id: tabIdOensket ?? ejer.activeTabId ?? null, was_capturing: false,
          note: 'Nothing was being captured on this tab.' + (egneIds.length ? ` Your captures are on tab ${egneIds.join(' and ')}: pass tab_id to stop one.` : '') };
      }
      return { ok: false, error: 'not-capturing', tab_id: tabIdOensket ?? ejer.activeTabId ?? null,
        note: 'Nothing is being captured on this tab. Call action "start" before the action whose requests you want to see' +
          ' (a capture also ends when the extension restarts, or when it has not been read for 10 minutes).' +
          (egneIds.length ? ` Your captures are on tab ${egneIds.join(' and ')}: pass tab_id to read one.` : '') };
    }

    case 'fetch': {
      // HTTP requests from background — NOT subject to CORS
      // R55 (Opus, MAALT i Chrome): uden credentials:'omit' bar kaldet brugerens cookies til enhver https-adresse og
      // gemte svarets cookies i profilen - uden fane og uden for sessionens sider. Det er netop hvad get_cookies og
      // set_cookies afviser. Et API-kald bruger et token i headers; brugerens cookies foelger ikke med og gemmes ikke.
      const options = {
        method: params.method || 'GET',
        headers: params.headers || {},
        credentials: 'omit',
      };
      if (params.body) options.body = typeof params.body === 'string' ? params.body : JSON.stringify(params.body);
      try {
        const resp = await fetch(params.url, options);
        const text = await resp.text();
        let json = null;
        try { json = JSON.parse(text); } catch {}
        return { ok: resp.ok, status: resp.status, body: json || text };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }

    case 'list_tabs': {
      // Return only this session's tabs
      const session = getSession(port);
      await emuleringKlar;
      const tabs = [];
      for (const tabId of session.tabIds) {
        try {
          const tab = await chrome.tabs.get(tabId);
          const emu = emuUd(emulering.get(tab.id));   // #132: saa agenten kan se, at fanen stadig vises som en telefon
          tabs.push({ id: tab.id, url: tab.url, title: tab.title, active: tab.active, ...(emu ? { emulating: emu } : {}) });
        } catch {
          session.tabIds.delete(tabId);
        }
      }
      return { tabs, session: session.label, color: session.color };
    }

    case 'tab_metrics':
      return await faneMaal(port);   // 1.37 (row 8.1): see faneMaal

    case 'get_cookies': {
      // MAALT 10/9, reproduceret i selen: uden `domain` blev filteret {} — altsaa INTET
      // filter, altsaa hver eneste cookie i profilen, inklusive httpOnly-sessionscookies
      // som sidens eget JS ikke maa se. Skemaet siger required: ['domain'], men serveren
      // videresender argumenter uvalideret, saa skemaet var en henstilling.
      if (!params.domain || typeof params.domain !== 'string' || !params.domain.trim()) {
        return {
          ok: false,
          error: 'domain-missing',
          hint: 'Give `domain`. Without it the call would return EVERY cookie in the profile — ' +
                'including from pages that have nothing to do with the task.',
        };
      }
      // MAALT 10/9, to runder. Foerste udgave gaettede domaeneslaegtskab ud fra fanernes
      // vaertsnavne ("a.example.com ligger under com"). Astra omgik det tre veje: en fane paa
      // https://com/ aabnede hele .com, en file://bank.example/-fane gav bankens cookies uden at
      // nogen side var aabnet, og et tomt vaertsnavn (about:blank) lod "bank.example." slippe
      // igennem. Et domaene kan man ikke raesonnere sig til uden public suffix-listen. Saa nu
      // spoerges Chrome i stedet: hvilke cookies ville du SENDE til de http(s)-sider sessionen har
      // aabne? Kun dem - og kun dem der passer paa det domaene der blev bedt om.
      const session = getSession(port);
      // Astra, tredje runde: en inkognito-fane har sit EGET cookie-lager. Uden storeId blev den
      // almindelige profils cookies laest for en inkognito-fane.
      let lagre = null;
      try { lagre = await chrome.cookies.getAllCookieStores(); } catch {}
      const lagerFor = (tabId) => (lagre || []).find((l) => (l.tabIds || []).includes(tabId))?.id;
      const sider = [];
      let ukendtLager = false;
      for (const id of session.tabIds) {
        const t = await chrome.tabs.get(id).catch(() => null);
        try {
          const u = new URL(t?.url || '');
          if ((u.protocol === 'https:' || u.protocol === 'http:') && u.hostname) {
            const storeId = lagerFor(id);
            // Astra (sign-off 11/9): fejlede getAllCookieStores for en inkognitofane, blev storeId udeladt, og Chrome
            // laeste den almindelige profils lager. Kan en inkognitofanes lager ikke findes, laeses intet for den.
            if (t.incognito && !storeId) { ukendtLager = true; continue; }
            // Fanens vaertsnavn er altid ASCII (punycode). Et afsluttende punktum er en ANDEN cookie-vaert i
            // Chromium (Astra, fjerde runde: x.example. fik cookies fra x.example) - saa det bevares.
            sider.push({ u, vaert: u.hostname.toLowerCase(), storeId });
          }
        } catch {}
      }
      if (!sider.length && ukendtLager) {
        return {
          ok: false, error: 'cookie-store-unknown',
          hint: 'The tab is an incognito window, and Chrome did not report its cookie store. Nothing was read - otherwise ' +
                'the regular profile\'s cookies would be returned instead.',
        };
      }
      const vaertsnavne = sider.map((x) => x.vaert);
      // Argumentet normaliseres som fanens adresse - "bücher.example" ER xn--bcher-kva.example.
      let d = params.domain.trim().toLowerCase().replace(/^\.+/, '');
      try { if (d) d = new URL('http://' + d + '/').hostname; } catch {}
      const slaegt = (a, b) => a === b || a.endsWith('.' + b) || b.endsWith('.' + a);
      if (!d || !vaertsnavne.some((h) => slaegt(h, d))) {
        return {
          ok: false, error: 'domain-not-in-session', domain: d, aabne: vaertsnavne,
          hint: 'Cookies can only be read for http(s) pages this session has open. Navigate to ' +
                'the page first - then the agent cannot read cookies from anything it is not working with.',
        };
      }
      // Noeglen er et JSON-array, saa "a|b" i sti og navn ikke kan laegge to cookies sammen til én.
      const fundne = new Map();
      const med = (c, storeId) => {
        const cd = String(c.domain || '').toLowerCase().replace(/^\./, '');
        if (slaegt(cd, d)) fundne.set(JSON.stringify([storeId ?? '', c.domain, c.path, c.name]), c);
      };
      for (const side of sider) {
        const lager = side.storeId ? { storeId: side.storeId } : {};
        // Fable (sign-off 11/9): en session paa http:// fik en Secure-cookie fra overdomaenet. {url} udelader dem selv,
        // men opslagene paa {domain} kender ikke sidens protokol. Chrome sender aldrig en Secure-cookie til http.
        // Astra (efterproevning af c1496d4): Chromium regner localhost for sikker og sender Secure-cookies dertil over http.
        const sikkerVaert = side.u.protocol === 'https:' || side.vaert === 'localhost' || side.vaert.endsWith('.localhost') ||
          /^127(\.\d{1,3}){3}$/.test(side.vaert) || side.vaert === '[::1]';
        const sendesOverProtokollen = (c) => !c.secure || sikkerVaert;
        // De cookies Chrome ville SENDE til siden - inklusive overdomaenets ...
        for (const c of await chrome.cookies.getAll({ url: side.u.href, ...lager })) med(c, side.storeId);
        // ... plus sidens EGNE cookies paa alle stier (Path=/api kom ikke med ovenfor). {domain} giver
        // ogsaa underdomaener og, for et public suffix, hele suffixet - saa kun cookies hvis domaene ER
        // vaertsnavnet.
        for (const c of await chrome.cookies.getAll({ domain: side.vaert, ...lager })) {
          if (String(c.domain || '').toLowerCase().replace(/^\./, '') === side.vaert && sendesOverProtokollen(c)) med(c, side.storeId);
        }
        // MAALT 11/9 af Astra (R5 F7): overdomaenets cookie paa en anden sti (Domain=.example.com; Path=/api) kom
        // med i 1.29.0, men ikke her: {url} giver kun sidens egen sti, og {domain: vaert} holdt kun cookies hvis
        // domaene ER vaertsnavnet. Chrome spoerges nu ogsaa om det domaene der blev bedt om, og kun cookies som
        // DENNE vaert ville faa tilsendt paa en eller anden sti beholdes. En host-only-cookie sendes kun til sin
        // egen vaert, saa den skal passe praecist.
        for (const c of await chrome.cookies.getAll({ domain: d, ...lager })) {
          const cd = String(c.domain || '').toLowerCase().replace(/^\./, '');
          const sendesTilVaerten = c.hostOnly ? side.vaert === cd : (side.vaert === cd || side.vaert.endsWith('.' + cd));
          if (sendesTilVaerten && sendesOverProtokollen(c)) med(c, side.storeId);
        }
      }
      return { cookies: [...fundne.values()].map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path })) };
    }

    case 'get_local_storage': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      const scriptResult = await safeExecuteScript(tab.id, (key) => key ? localStorage.getItem(key) : JSON.stringify(Object.fromEntries(Object.entries(localStorage))), [params.key || null]);
      if (!scriptResult.cspBlocked) {
        return { value: scriptResult.result };
      }
      const expr = params.key
        ? `localStorage.getItem(${JSON.stringify(params.key)})`
        : `JSON.stringify(Object.fromEntries(Object.entries(localStorage)))`;
      const value = await debuggerEval(tab.id, expr);
      return { value, method: 'debugger' };
    }

    case 'set_cookies': {
      // MAALT 11/9 af Opus og Fable (e2e-review): laesningen er begraenset til sessionens egne sider, men skrivningen satte
      // cookies paa ETHVERT domaene - ogsaa sider sessionen aldrig har aabnet (og butikkens begrundelse lovede det modsatte).
      // Samme regel begge veje: kun de http(s)-vaerter sessionen har aabne.
      // MAALT 11/9 (e2e runde 2): slaegtskabet blev laest BEGGE veje, saa en cookie til et uaabnet UNDERdomaene slap
      // igennem (Astra), adressen kom fra kalderen i stedet for sessionens side (Opus), og en inkognitofane skrev i den
      // almindelige profils lager (Opus). Reglen er nu laesningens: cookiens domaene skal vaere vaerten selv eller et
      // overdomaene vaerten faar cookies fra, adressen bygges af sidens egen oprindelse (saa Chrome haandhaever bl.a.
      // public suffix), og lageret foelger fanen.
      const saetSession = getSession(port);
      let saetUkendtLager = false;
      let saetLagre = null;
      try { saetLagre = await chrome.cookies.getAllCookieStores(); } catch {}
      const saetSider = [];
      for (const id of saetSession.tabIds) {
        const t = await chrome.tabs.get(id).catch(() => null);
        try {
          const u = new URL(t?.url || '');
          if ((u.protocol !== 'https:' && u.protocol !== 'http:') || !u.hostname) continue;
          const storeId = (saetLagre || []).find((l) => (l.tabIds || []).includes(id))?.id;
          if (t.incognito && !storeId) { saetUkendtLager = true; continue; }
          saetSider.push({ u, vaert: u.hostname.toLowerCase(), storeId });
        } catch {}
      }
      if (!saetSider.length && saetUkendtLager) {
        return {
          ok: false, error: 'cookie-store-unknown',
          hint: 'The tab is an incognito window, and Chrome did not report its cookie store. Nothing was written - otherwise ' +
                'the cookie would land in the regular profile instead.',
        };
      }
      // Sidens vaert faar cookies fra sig selv og fra sine overdomaener - ikke fra et underdomaene den ikke har aabnet.
      // MAALT 12/9 af Astra: `find` tog den FOERSTE fane der endte paa domaenet, saa en aaben a.example.com vandt over en
      // lige saa aaben example.com - og adressen blev derefter bygget af den forkerte vaert. Den noejagtige vaert vinder nu.
      // Slaegtskabs-stien (sidens vaert faar cookies fra sit overdomaene) kraever at kalderen SELV har sagt `domain`:
      // uden `domain` er cookien host-only, og saa kan oensket ikke opfyldes fra et underdomaene.
      const saetSideFor = (cd, eksplicitDomaene) =>
        saetSider.find((s) => s.vaert === cd)
        || (eksplicitDomaene ? saetSider.find((s) => s.vaert.endsWith('.' + cd)) : undefined);
      const results = [];
      const cookieList = Array.isArray(params.cookies) ? params.cookies : [params];
      for (const c of cookieList) {
        let cd = String(c.domain || '').trim().toLowerCase().replace(/^\.+/, '');
        if (!cd && c.url) { try { cd = new URL(c.url).hostname.toLowerCase(); } catch {} }
        try { if (cd) cd = new URL('http://' + cd + '/').hostname; } catch {}
        const side = cd ? saetSideFor(cd, Boolean(String(c.domain || '').trim())) : null;
        if (!side) {
          results.push({
            ok: false, name: c.name, error: 'domain-not-in-session', domain: cd || null,
            aabne: saetSider.map((s) => s.vaert),
            hint: 'Cookies can only be set for http(s) pages this session has open, and only for the page\'s own domain ' +
                  'or - if you supply domain yourself - a parent domain it receives cookies from. Navigate to the page first.',
          });
          continue;
        }
        try {
          const cookie = await chrome.cookies.set({
            // Adressen bygges af sessionens egen side - saa Chrome selv haandhaever sine domaeneregler (public suffix osv.).
            url: side.u.origin + (typeof c.path === 'string' && c.path.startsWith('/') ? c.path : '/'),
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path || '/',
            secure: c.secure !== false,
            httpOnly: c.httpOnly || false,
            sameSite: c.sameSite || 'lax',
            ...(side.storeId ? { storeId: side.storeId } : {}),
          });
          results.push({ ok: true, name: c.name });
        } catch (e) {
          results.push({ ok: false, name: c.name, error: e.message });
        }
      }
      return { results };
    }

    case 'set_local_storage': {
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      const key = params.key;
      const val = params.value;
      const expr = `localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(val)})`;
      try {
        const scriptResult = await safeExecuteScript(tab.id, (k, v) => { localStorage.setItem(k, v); return { ok: true }; }, [key, val]);
        if (!scriptResult.cspBlocked) return scriptResult.result;
      } catch {}
      await debuggerEval(tab.id, expr);
      return { ok: true, method: 'debugger' };
    }

    case 'console_logs': {
      const tab = await getSessionTab(port);
      const count = params.count || 50;
      // Runtime.enable replays the current document's messages and uncaught errors, but only when the domain was off:
      // listen first, then switch it off and on.
      const raa = [];
      const handler = (source, method, ep) => {
        if (source.tabId !== tab.id || source.sessionId) return;
        if (konsolLinje(method, ep)) { raa.push([method, ep]); if (raa.length > 200) raa.shift(); }
      };
      // A replayed line has no preview of its objects, only their ids: ask for the content while Runtime is still on.
      const indhold = async (a) => {
        if (!a || a.type !== 'object' || a.value !== undefined || a.preview || !a.objectId || (a.subtype && a.subtype !== 'array')) return;
        const r = await cdpSend(tab.id, 'Runtime.callFunctionOn', { objectId: a.objectId, returnByValue: true,
          functionDeclaration: 'function () { try { return JSON.stringify(this).slice(0, 2001); } catch { return null; } }' }).catch(() => null);
        if (typeof r?.result?.value === 'string') a.somTekst = r.result.value;
      };
      try {
        await debuggerAttach(tab.id);
        chrome.debugger.onEvent.addListener(handler);
        await cdpSend(tab.id, 'Runtime.disable').catch(() => {});
        await cdpSend(tab.id, 'Runtime.enable');
        // Chrome does not promise that the replay arrives before the answer: wait until no more lines come.
        for (let i = 0, foer = -1; i < 10 && raa.length !== foer; i++) { foer = raa.length; await new Promise((r) => setTimeout(r, 50)); }
        const start = await cdpSend(tab.id, 'Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true }).catch(() => null);
        const t0 = start?.result?.value;
        const sidste = raa.slice(-count);
        await Promise.all(sidste.flatMap(([, ep]) => ep.args || []).map(indhold));
        return { logs: sidste.map(([m, ep]) => konsolLinje(m, ep)), ...(Number.isFinite(t0) ? { since: new Date(t0).toISOString() } : {}),
          note: 'Console messages and uncaught errors of the current page since it loaded (since). Not included: earlier pages, ' +
            'what console.clear() removed, network and security messages of the browser itself, and frames from other sites.' };
      } catch (e) {
        return { logs: [], error: e.message };
      } finally {
        chrome.debugger.onEvent.removeListener(handler);
        cdpSend(tab.id, 'Runtime.disable').catch(() => {});
      }
    }

    case 'fill_secret':
      // 1.37 (row 2.5b, «Godkend login»): see the block «Godkend login» above the message handler.
      return hemmeligAnmod(port, kald, params);

    case 'secret_to_keychain':
      // 1.37 (row 9.5, «Gem i nøglering»): the same block; the card is the keychain variant, and the value leaves only sealed (offscreen.js).
      return hemmeligAnmod(port, kald, params, 'noeglering');

    case 'ask_user': {
      // R57 (Opus, maalt i Chrome): paa Chromes fejlside og paa sider udvidelsen ikke maa tegne paa (about:blank,
      // chrome-extension://) kastede kaldet Chromes raa fejltekst - EFTER at fanen var aktiveret og en notifikation
      // oprettet, som aldrig blev ryddet. Derfor tjekkes fanen nu foer den aktiveres, og intet vises, naar spoergsmaalet
      // ikke kan tegnes.
      const tab0 = await getSessionTab(port);
      const adresse = tab0.url || tab0.pendingUrl || '';
      const vist = adresse.split(/[?#]/)[0] || 'an empty tab';
      const timeout = Number(params.timeout) || 120000;
      const fields = Array.isArray(params.fields) ? params.fields : [];
      const hasFields = fields.length > 0;
      const session = getSession(port);
      // En prompt med felter hoerer til det site, fanen staar paa. Uden et http(s)-origin kan svaret ikke bindes til
      // noget, saa den stilles ikke (R51).
      const origin = hasFields ? askOrigin(adresse) : null;
      if (hasFields && !origin) {
        throw new Error('browser_ask_user with fields needs the tab to be on a web page (http or https) or a local file, ' +
          'so the answer can be tied to that address. Navigate to the page first, or ask without fields.');
      }
      if (!/^(https?|file):/i.test(adresse)) {
        throw new Error(`browser_ask_user draws the question in the tab, and the tab shows ${vist}, where the extension ` +
          'cannot draw. Navigate to a web page or a local file first. Nothing was shown to the user.');
      }
      // R61 (Astra): «Nothing was shown» er kun sandt, naar fejlsiden opdages FOER fanen aktiveres.
      const fejlside = (vist2 = 'Nothing was shown to the user.') => new Error(`The tab shows Chrome's error page: ${vist} did ` +
        `not load, so the question cannot be drawn there. Navigate to a page that loads, then ask again. ${vist2}`);
      const rammer = await chrome.webNavigation.getAllFrames({ tabId: tab0.id }).catch(() => null);
      if (Array.isArray(rammer) && rammer.some((f) => f.frameId === 0 && f.errorOccurred)) throw fejlside();
      const tab = await getSessionTab(port, true);

      // Activate tab + alert badge
      await chrome.tabs.update(tab.id, { active: true });
      chrome.action.setBadgeText({ text: '!' });
      chrome.action.setBadgeBackgroundColor({ color: '#f59e0b' });
      const notifId = 'mcp-ask-' + Date.now();
      // R57 (Opus): clear() kunne koere, foer create() var faerdig, og saa blev notifikationen staaende for et spoergsmaal,
      // agenten allerede havde opgivet. Rydningen venter nu paa oprettelsen.
      const notifKlar = Promise.resolve(chrome.notifications.create(notifId, {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title: `${session.label} - Action Required`,
        message: params.message,
        requireInteraction: true,
        silent: false,
        priority: 2,
      })).catch(() => {});

      // A newer question in the same tab replaces the old one. Before, the old prompt was
      // removed from the page but its caller was left waiting until the server gave up.
      for (const ask of [...pendingAsks.values()]) {
        if (ask.tabId === tab.id) ask.finish({ acknowledged: false, action: 'replaced', values: {} });
      }

      // MAALT 21/8: her stod `params.title` raat. Skemaet siger at title er VALGFRI
      // med standarden "Agent360 - Action Required", men udelades den, er vaerdien
      // undefined — og chrome.scripting.executeScript afviser hele kaldet med
      // "Error at property 'args': Error at index 1: Value is unserializable".
      // Altsaa styrtede human-in-the-loop-vaerktoejet hver gang en agent fulgte sit
      // eget skema. Det blev aldrig fanget, fordi ask_user stod som "springes over"
      // i flowtesten — den eneste der kunne have set det.
      //
      // Alle vaerdier tvinges nu til serialiserbare vaerdier, og standarden
      // anvendes der hvor den er lovet.
      const askId = 'ask-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      const spec = {
        askId,
        message: String(params.message ?? ''),
        title: String(params.title ?? 'Agent360 - Action Required'),
        fields: fields.map((f) => ({
          name: String(f?.name ?? ''),
          label: String(f?.label ?? f?.name ?? ''),
          type: String(f?.type ?? 'text'),
        })),
        hasFields: Boolean(hasFields),
        sessionLabel: String(session.label ?? 'Claude'),
        deadline: Date.now() + timeout,
        origin,
      };

      let finish;
      const answered = new Promise((resolve) => {
        let timer;
        finish = (result) => {
          if (!pendingAsks.has(askId)) return;
          // #133 (review F2): en optagelse af fanen holder pause, til prompten er fjernet (done og skip fjerner den selv paa siden).
          optAskLukket(tab.id, result.action !== 'done' && result.action !== 'skip' ? eraseAskPrompt(tab.id, askId) : null);
          pendingAsks.delete(askId);
          clearTimeout(timer);
          // Restore badge
          const count = [...sessions].filter(([k, s]) => Number(k) > 0 && s.beholdt !== true).length;   // #95: beholdte taeller ikke
          chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
          chrome.action.setBadgeBackgroundColor({ color: '#22c55e' });
          malPauseMaerke() || malHemmeligMaerke() || malOptagelsesMaerke();   // #133: KEY eller REC vender tilbage, naar spoergsmaalet er besvaret
          notifKlar.then(() => chrome.notifications.clear(notifId)).catch(() => {});
          resolve(result);
        };
        timer = setTimeout(() => finish({ acknowledged: false, action: 'timeout', values: {} }), timeout);
      });
      const ask = { tabId: tab.id, spec, finish, origin, startet: Date.now() };   // #133: startet - optagelsens pause regnes herfra
      pendingAsks.set(askId, ask);
      optAskSkiftede(tab.id);   // #133 (review F2): en fangst i luften nu kasseres

      try {
        await drawAskPrompt(ask, false);
      } catch (e) {
        finish({ acknowledged: false, action: 'error', values: {} });
        // Fejlsiden kan ogsaa opstaa mellem tjekket og tegningen.
        if (/showing error page/i.test(e?.message || '')) {
          throw fejlside('The tab had already been made active and a notification posted; the notification is removed as soon as it exists.');
        }
        throw e;
      }
      return answered;
    }

    case 'select_frame': {
      const start = modtaget;
      const slut = agentKodeSlut(start);
      const tab = await getSessionTab(port);
      if (tab.url.startsWith('chrome://')) throw new Error('Cannot access chrome:// pages');
      await markerAgentKode(tab.id);   // 1.37: as in execute_script
      const frameIndex = params.frame_index ?? 0;
      const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
      if (!frames?.[frameIndex]) {
        return { error: `Frame ${frameIndex} not found. Available: ${frames?.length || 0} frames`, sent: false, frames: frames?.map((f, i) => ({ index: i, url: f.url })) };
      }
      const valgt = frames[frameIndex];
      // Som i execute_script (v1.26): accepter `script` som alias for `code`. Samme navne-uoverensstemmelse har foer
      // faaet vaerktoejer til at se brudte ud i tavshed.
      if (params.code == null && typeof params.script === 'string') params.code = params.script;
      // 1.31.0: kun gennem debuggeren, i framens STANDARDkontekst (framens egne globale variabler, som MAIN foer). Uden
      // kode laeses framens tekst med et fast udtryk fra pakken - ingen streng bygges eller kompileres i udvidelsen.
      const code = params.code || FRAME_TEKST_UDTRYK;
      let maal;
      try {
        maal = await findFrameKontekst(tab.id, frames, valgt, slut);
      } catch (e) {
        // Er framen vaek i mellemtiden, er fejlen forbigaaende, uanset hvad opslaget sagde. Opslaget er ogsaa bundet af tiden.
        const findes = !!(e && e.varig) && await inden(Promise.resolve().then(() => chrome.webNavigation.getFrame({ tabId: tab.id, frameId: valgt.frameId })),
          Math.min(slut, Date.now() + 300), 'checking the frame').catch(() => null);
        const varig = !!(e && e.varig) && !!findes;
        return { ok: false, error: 'frame-not-reachable', sent: false, retry: !varig, frame_url: valgt.url, detail: String(e?.message || e),
          note: varig
            ? 'Nothing was run. The extension may not run in this frame, so it cannot be identified through the Chrome ' +
              'debugger, and calling again will give the same answer. Work with it from the page instead (browser_execute_script, ' +
              'or tools such as browser_click and browser_get_page_content).'
            : 'Nothing was run. The frame was not found, or the search was incomplete when the call ran out of time (the frame ' +
              'may still be loading, or it navigated, closed or was replaced). Call browser_list_frames and try once more.' };
      }
      try {
        // frame_url er adressen paa det dokument, maerket blev sat i (og koden koerte i) - ikke getAllFrames' aeldre bud.
        return { ...(await koerAgentKode(tab.id, code, maal.kontekst, slut, vagt)), frame_url: maal.adresse || valgt.url };
      } catch (e) {
        // Framens kontekst forsvandt, mellem den blev fundet og koden blev sendt (fx en side, der udskifter sine frames):
        // intet er koert, og et nyt forsoeg kan lykkes.
        if (e && e.ikkeSendt) {
          return { ok: false, error: 'frame-not-reachable', sent: false, retry: true, frame_url: maal.adresse || valgt.url, detail: e.message,
            note: 'Nothing was run; the frame changed or the call ran out of time before the code could be sent. Call ' +
                  'browser_list_frames and try once more.' };
        }
        throw e;
      } finally {
        // Oprydningen (maerket, auto-attach) koerer videre efter svaret og holder det ikke (R133, Astra).
        maal.ryd().catch(() => {});
      }
    }

    case 'list_frames': {
      const tab = await getSessionTab(port);
      const frames = await chrome.webNavigation.getAllFrames({ tabId: tab.id });
      return { frames: frames?.map((f, i) => ({ index: i, url: f.url, frame_id: f.frameId, parent_frame_id: f.parentFrameId })) || [] };
    }

    case 'get_new_tab': {
      // 1.35 (#89): se nyeFaner ved onCreated. Kun faner aabnet fra sessionens egne faner, og - uden tab_id - kun siden dens sidste
      // input. Brugerens faner og andre sessioners kommer aldrig i betragtning, saa der er intet not-ours-svar med et fremmed fane-id.
      const vent = Math.min(Math.max(Number(params.wait_ms ?? 3000) || 0, 0), 10000);
      const session = getSession(port);
      const giv = async (id) => {
        let tab;
        try { tab = await chrome.tabs.get(id); } catch { nyeFaner.delete(id); return null; }
        await addTabToSession(port, id);
        nyeFaner.delete(id);
        return { id: tab.id, url: tab.url, title: tab.title };
      };
      if (params.tab_id != null) {
        const e = nyeFaner.get(params.tab_id);
        if (!e || e.session !== session) {
          return { error: 'not-a-new-tab-of-yours', note: 'Only a tab that one of your own tabs opened, that is still open and has not been ' +
            'handed to you yet, can be chosen here. A tab the user opened is theirs. Use browser_navigate(new_tab: true) to open one.' };
        }
        const svar = await giv(params.tab_id);
        if (svar) return svar;
        return { error: 'tab-closed', tab_id: params.tab_id, note: 'That tab closed before it could be handed to you. ' +
          'Call browser_get_new_tab without tab_id to see the tabs that are still open.' };
      }
      const sidenInput = () => {
        const nr = session.inputNr || 0;
        let id = null;
        for (const [t, e] of nyeFaner) if (e.session === session && e.input === nr) id = t;   // den nyeste
        return id;
      };
      const slut = Date.now() + vent;
      for (;;) {
        const id = sidenInput();
        if (id != null) { const svar = await giv(id); if (svar) return svar; continue; }
        if (Date.now() >= slut) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const tidligere = [];
      for (const [t, e] of [...nyeFaner]) {
        if (e.session !== session) continue;
        try { const tab = await chrome.tabs.get(t); tidligere.push({ id: tab.id, url: tab.url, title: tab.title }); }
        catch { nyeFaner.delete(t); }
      }
      return {
        error: 'no-new-tab-yet', waited_ms: vent, earlier_new_tabs: tidligere.slice(-5),
        note: 'No tab has opened from your tabs since your last click, key press, script or list choice. If the page opens ' +
          'it a moment later, call again (wait_ms waits up to 10 s). A popup blocker can stop a tab when the click went ' +
          'through a script. earlier_new_tabs are tabs your tabs opened before that; pass one as tab_id if it is the one you meant.',
      };
    }

    case 'set_group_label': {
      // #91 (1.35): agenten navngiver sin fanegruppe, saa brugeren kan se hvilken gruppe der hoerer til hvilken opgave. Navnet staar
      // paa sessionen (som gruppen tegnes ud fra), og maerket egetNavn faar gendannelsen til at beholde det. Tomt navn = standard.
      const session = getSession(port);
      const farve = params.color == null || params.color === '' ? null : String(params.color).toLowerCase();
      if (farve != null && !GRUPPE_FARVER.includes(farve)) {
        return { ok: false, error: 'bad-color', colors: GRUPPE_FARVER, note: 'Chrome tab groups only have these colours. Nothing was changed.' };
      }
      // R186: formattegn (retningsskift, nulbredde) fjernes, styretegn og blanktegn bliver ét mellemrum, og der klippes efter 30 TEGN -
      // ikke 30 UTF-16-enheder, saa en emoji aldrig deles midt over.
      const renset = Array.from(String(params.label ?? '').replace(/[\p{Cf}\p{Cs}]+/gu, '').replace(/[\p{Cc}\s]+/gu, ' ').trim()).slice(0, 30).join('').trim();
      const standardform = STANDARDFORM.test(renset);
      // R186: «Claude N» er standardnavnene, brugeren skelner sessionerne paa - et eget navn maa ikke ligne en anden sessions.
      // 1.36: det gaelder alle standardnavne («Codex N», «Agent N» …), og sessionens eget er det, dens program giver.
      if (standardform && renset.replace(/\s+/g, '').toLowerCase() !== standardNavn(session).replace(/\s+/g, '').toLowerCase()) {
        return { ok: false, error: 'reserved-label', note: '"Claude N", "Codex N" and the other default names are how the user tells ' +
          'sessions apart. Name the group after the task, or send an empty label to get your own default back. Nothing was changed.' };
      }
      // R187: sessionens eget «Claude N» er standardnavnet, ikke et eget navn. Gemt som eget navn gendannes det ordret, ogsaa naar
      // gendannelsen giver sessionen et andet nummer - og saa hedder to grupper «Claude 1» i samme farve igen (22/8).
      const navn = standardform ? '' : renset;
      if (navn) {
        session.label = navn;
        session.egetNavn = true;
        if (farve) session.color = farve;
      } else {
        session.label = standardNavn(session);
        session.egetNavn = false;
        session.color = SESSION_COLORS[((session.nummer || 1) - 1) % SESSION_COLORS.length];
      }
      let anvendt = false;
      if (session.groupId != null) {
        try { await chrome.tabGroups.update(session.groupId, { title: gruppeTitel(session), color: session.color }); anvendt = true; }
        catch { /* gruppen er vaek; naeste gruppe tegnes med navnet */ }
      }
      persistSessions();
      return { ok: true, label: session.label, color: session.color, applied: anvendt,
        ...(anvendt ? {} : { note: 'Your session has no tab group yet. The name is used when its first tab is grouped - open a tab first ' +
          '(browser_navigate), because a session without tabs is not kept when Chrome restarts the extension.' }) };
    }

    case 'switch_tab': {
      const session = getSession(port);
      if (!Number.isInteger(params.tab_id)) {
        throw new Error(`browser_switch_tab needs tab_id, a tab id number from browser_list_tabs (got ${JSON.stringify(params.tab_id) ?? 'none'}). Nothing was switched.`);
      }
      if (!session.tabIds.has(params.tab_id)) {
        throw new Error(`Tab ${params.tab_id} does not belong to this session (${session.label})`);
      }
      // 14/10 (Gustav: «den bliver ved med at tage min computer»): MAALT i transskripterne - to underagenter kaldte
      // switch_tab 125 gange paa 8 minutter, og hvert kald hev Chrome frem foran det program han arbejdede i. Vinduet
      // tages derfor KUN frem med bring_to_front: true. Fanen goeres stadig aktiv i sit vindue, saa den kan modtage mus og
      // taster. (MAALT 14/10 i headless Chrome: en regel om ikke at skifte fane i brugerens eget vindue fik fire klik-tilfaelde
      // til at fejle, fordi fanen saa aldrig blev aktiv. Agentens egen fane i sit eget vindue: navigate med eget_vindue.)
      // 31/8-laeren staar ved magt: et tildaekket vindue er 'hidden', og Chrome struber dets timere. Svaret siger det
      // derfor (visibility), i stedet for at tage skaermen for at undgaa det.
      const foran = params.bring_to_front === true;
      let tab = await chrome.tabs.get(params.tab_id);
      if (tab.active !== true) tab = (await chrome.tabs.update(tab.id, { active: true })) || tab;
      let vinduesFokus = null;   // null = ikke forsoegt
      if (foran) {
        try {
          await chrome.windows.update(tab.windowId, { focused: true });
          vinduesFokus = true;
        } catch (e) {
          // Vinduet kan vaere lukket eller paa et andet Space. Fanen er stadig aktiv;
          // svaret siger aerligt at den ikke kunne bringes frem.
          vinduesFokus = false;
        }
      }
      skiftAktiv(session, tab.id);
      persistSessions();
      // #159 (fund 2): en side bag en aaben boks svarer ikke - spoergsmaalet om synlighed blev ved at vente, til serveren gav op efter 30 s.
      // En kendt boks spoerges der slet ikke bag; en boks, vi ikke saa aabne, afsloeres af at siden ikke svarer inden navigates port.
      let synlighed = null;
      let aabenBoks = dialogFaner.get(tab.id)?.boks || null;
      let sideTav = false;
      if (!aabenBoks) {
        const probe = await venteMedFrist(
          indsproejt({ target: { tabId: tab.id }, func: () => document.visibilityState })
            .then(([r]) => r?.result ?? null, () => null),   // en side scripts ikke maa naa (chrome://, butikken): synligheden er ukendt
          NAV_FRISTER.port);
        if (probe === FRIST_UDLOEB) {
          aabenBoks = dialogFaner.get(tab.id)?.boks || null;   // koordinatoren kan have set den aabne, mens vi ventede
          sideTav = !aabenBoks;
        } else {
          synlighed = probe;
        }
      }
      const svar = { id: tab.id, url: tab.url, title: tab.title, windowFocused: vinduesFokus, visibility: synlighed,
        ...(aabenBoks ? { dialog_open: { type: aabenBoks.type, message: aabenBoks.message } } : {}) };
      // Husets maaling (README «The agent keeps pulling a tab in front of me»): taster, hover, koordinatklik og udfyldning
      // af et felt fundet ved tekst lander kun, naar Chrome har styresystemets fokus. Uden den saetning sender vaerktoejernes
      // «call browser_switch_tab and try again» agenten i ring.
      if (vinduesFokus !== true) {
        svar.note = (synlighed === 'hidden'
          ? 'The page is hidden (its window is covered or minimized), and Chrome slows timers in hidden pages, so a page ' +
            'that is still building can be read half-done: wait for the content you need with browser_wait. A list that ' +
            'loads while scrolling (browser_extract_list) stops early in a hidden page; if the page has to be visible, ask ' +
            'the user (browser_ask_user) and only then call again with bring_to_front: true. '
          : '') +
          'Chrome was left where it is, not brought in front of the user. Navigating, reading, screenshots, scripts and ' +
          'clicks by selector work like this. Key presses, hover, coordinate clicks and fields found by text may not land ' +
          'while Chrome is not in front: read landed in their answers. If one of them answers that nothing landed, ask the ' +
          'user (browser_ask_user) and only then call again with bring_to_front: true.';
      }
      if (aabenBoks) {
        svar.note = `A JavaScript dialog (${aabenBoks.type}) is open on this tab. The tab is your active tab now, but the page behind a dialog ` +
          'answers nothing, so its visibility was not asked and a script would not run. ' + DIALOG_AABEN_RAAD + (svar.note ? ' ' + svar.note : '');
      } else if (sideTav) {
        svar.note = `The page did not answer within ${Math.round(NAV_FRISTER.port / 1000)} s, so its visibility is unknown: it is busy, or a dialog ` +
          'is open that the extension did not see open (one that opened before anything listened). The tab is your active tab now. ' +
          'Ask the user (browser_ask_user) to look at the tab, or answer a dialog with browser_handle_dialog.' +
          (svar.note ? ' ' + svar.note : '');
      }
      return svar;
    }

    case 'close_tab': {
      const session = getSession(port);
      const tabId = params.tab_id;
      if (!session.tabIds.has(tabId)) {
        throw new Error(`Tab ${tabId} does not belong to this session (${session.label})`);
      }
      // Maerk lukningen som agentens egen. Ellers laeser onRemoved den tomme session som
      // "brugeren er faerdig" og lukker serveren ned midt i samtalen (MAALT 22/8).
      // 1.33 (privat rapport 3.1, MAALT paa 1.30.1): var fanen den sidste i Chromes sidste vindue, lukkede vinduet - og paa
      // Windows og Linux hele Chrome, saa naeste kald fik «extension not connected». Nu bliver en tom fane staaende i vinduet,
      // og svaret siger det. Lukningen afvises ikke: serveren lukker selv en partitions faner gennem close_tab.
      // R173 (Astra, MAALT): et afvist opslag eller en afvist oprettelse blev slugt, og fanen blev lukket alligevel; og to
      // samtidige lukninger saa begge to faner og lukkede dem begge. Nu standser en fejl lukningen (intet lukkes), og
      // lukningerne koerer én ad gangen, saa den anden ser vinduet, som det er efter den foerste.
      // R174 (Opus, MAALT i Chrome 155): chrome.tabs.remove svarer aldrig, naar siden viser «Leave site?» eller er travl - og med
      // én faelles koe stoppede én saadan lukning alle close_tab i alle sessioner. Koeen daekker nu kun tjekket af vinduet og den
      // tomme fane og slippes, saa snart fjernelsen er SENDT; faner under lukning taelles ikke med som tilbage i vinduet.
      const forbered = async () => {
        let holdtAaben = false;
        const fane = await chrome.tabs.get(tabId);
        // 1.37 (row 8.1): the tab guard of the server asks for the close with require_group. Looked at HERE, right before the tab is removed
        // (and after the closes that were queued before it): only a tab that sits in this session's own tab group, or in a window the
        // session opened itself (round 2b), is closed.
        if (params.require_group === true && !faneErSessionens(session, tabId, fane)) return { udenforGruppen: true };
        // R173 (Opus, MAALT i rigtig Chrome): et popup- eller app-vindue holder ogsaa Chrome i live, ikke kun et normalt.
        const vinduer = await chrome.windows.getAll({ populate: true, windowTypes: ['normal', 'popup', 'app'] });
        const andre = (w) => (w.tabs || []).some((t) => t.id !== tabId && !fanerUnderLukning.has(t.id));
        const mit = vinduer.find((w) => w.id === fane.windowId);
        if (!(mit && andre(mit)) && !vinduer.some((w) => w.id !== fane.windowId && andre(w))) {
          await chrome.tabs.create({ windowId: fane.windowId, url: 'about:blank', active: false });
          // Staar en anden fane i vinduet stadig og venter paa at blive lukket, er det ikke sikkert, at denne var den sidste.
          holdtAaben = (mit && (mit.tabs || []).some((t) => t.id !== tabId && fanerUnderLukning.has(t.id))) ? 'ventende' : true;
        }
        agentLukkedeFaner.add(tabId);
        fanerUnderLukning.add(tabId);
        const fjern = chrome.tabs.remove(tabId);
        const ryd = () => fanerUnderLukning.delete(tabId);
        fjern.then(ryd, ryd);
        return { holdtAaben, fjern };
      };
      // R176 (Astra, MAALT): fristen begyndte efter forberedelsen, saa et kald kunne vare laengere end serverens 5 s.
      const slut = Date.now() + LUK_FANE.ms;
      // Measured in Chrome 25/12: a second close of a tab that is asking "Leave site?" after the first one closes it without an answer, and what was
      // typed there is gone. The dialog may be unknown (no debugger on the tab), so a tab whose earlier close has not ended is asked if it answers.
      // The tab guard of the server (require_group) closes a tab that has run wild, and is not held back.
      if (params.require_group !== true) {
        const boks = staaendeBoks(tabId);
        const venter = boks?.type === 'beforeunload' || (fanerUnderLukning.has(tabId) &&
          await venteMedFrist(indsproejt({ target: { tabId }, func: () => true }).catch(() => null), LUK_FANE.svarMs) === FRIST_UDLOEB);
        const nu = staaendeBoks(tabId) || boks;
        if (venter) {
          return { ok: false, error: 'dialog-open', sent: false, tab_id: tabId, ...(nu ? dialogFelter(nu) : {}),
            note: 'The tab waits for an answer to a dialog' + (nu ? '' : ' (probably "Leave site?", after the earlier close)') + ', and the page may hold unsaved work. ' +
              'The close was not sent, because a second one closes the tab without an answer. ' + (nu ? 'If this is not your active tab, call browser_switch_tab first. ' +
                DIALOG_AABEN_RAAD : 'The dialog cannot be answered from here: ask the user (browser_ask_user) to look at the tab.') };
        }
      }
      const tur = fanelukninger.then(forbered);
      fanelukninger = tur.catch(() => {});
      const udfald = await tur;
      if (udfald.udenforGruppen) {
        return { ok: false, error: 'tab-not-in-group', tab_id: tabId,
          note: 'The tab is not in this session\'s own tab group or in a window this session opened itself (it may have been dragged out), so it was not closed.' };
      }
      const { holdtAaben, fjern } = udfald;
      if (await venteMedFrist(fjern, Math.max(0, slut - Date.now())) === FRIST_UDLOEB) {
        // R176 (Astra, MAALT i modellen): en udloebet frist er ikke bevis for, at lukningen er opgivet - fjernelsen gik igennem
        // 400 ms senere, og en lukning af den anden fane imens havde regnet med, at denne holdt vinduet aabent: nul faner.
        // Fanen bliver derfor «under lukning», til Chrome svarer. Prisen er i hoejst en unoedig tom fane (R175, Opus), aldrig et
        // lukket Chrome.
        const spoerger = staaendeBoks(tabId);
        return { ok: false, error: 'tab-not-closed', tab_id: tabId, ...(spoerger ? dialogFelter(spoerger) : {}), ...(holdtAaben ? { kept_window_open: true } : {}),
          note: (spoerger?.type === 'beforeunload' ? 'The page asks "Leave site?" (it may hold unsaved work), and the tab is still open. Do not close it again: ' +
              'a second close closes it without an answer. If this is not your active tab, call browser_switch_tab first. ' + DIALOG_AABEN_RAAD
            : `Chrome did not close the tab within ${LUK_FANE.ms} ms: the page may be asking "Leave site?" (it may hold ` +
            'unsaved work) or be busy, and the tab is still open. The close may still happen later, if the prompt is answered ' +
            'with Leave. Ask the user (browser_ask_user) to look at the tab.') +
            (holdtAaben ? ' An empty tab was already left in the window, because this looked like the last tab.' : '') };
      }
      session.tabIds.delete(tabId);
      const varAktiv = session.activeTabId === tabId;
      if (varAktiv) session.activeTabId = null;
      persistSessions();
      // R173 (Opus): efter at agenten lukkede sin aktive fane, svarer naeste kald no-active-tab - det skal staa i svaret.
      return { ok: true, remaining: session.tabIds.size, ...(varAktiv && session.tabIds.size ? { active_tab: null,
        active_note: 'This was the session\'s active tab, so the session has no active tab now: call browser_switch_tab ' +
          'with the tab to continue in (browser_list_tabs lists them) before the next call.' } : {}),
        ...(holdtAaben ? { kept_window_open: true,
        note: holdtAaben === 'ventende'
          ? 'An empty tab was left in this window: the only other tab in Chrome is still being closed (its close has not ' +
            'finished), and if it goes, Chrome would close and disconnect the extension.'
          : 'This was the last tab in Chrome\'s last window, so an empty tab was left in that window: closing it would ' +
            'have closed Chrome and disconnected the extension.' } : {}) };
    }

    case 'solve_captcha': {
      const tab = await getSessionTab(port);
      const action = params.action || 'detect';

      // ── Detect CAPTCHA on page ──
      if (action === 'detect') {
        const detection = await detectCaptcha(tab.id);
        return detection;
      }

      // ── Auto-click reCAPTCHA checkbox ──
      if (action === 'click_checkbox') {
        const result = await clickRecaptchaCheckbox(tab.id);
        // Wait for challenge or pass
        await new Promise(r => setTimeout(r, 2500));
        // Re-detect to see if it passed or image challenge appeared
        const after = await detectCaptcha(tab.id);
        return { ...result, after };
      }

      // ── Click specific grid cells (AI vision guided) ──
      if (action === 'click_grid') {
        const cells = params.cells || [];
        if (!cells.length) return { error: 'No cells specified' };
        const result = await clickCaptchaGridCells(tab.id, cells, params.grid);
        return result;
      }

      // ── Human fallback ──
      if (action === 'ask_human') {
        return { method: 'human', instructions: 'Call browser_ask_user with message: "A CAPTCHA needs to be solved. Please solve it in the browser and click Done when finished."' };
      }

      return { error: 'Unknown action: ' + action };
    }

    case 'upload_file': {
      const tab = await getSessionTab(port);
      const raaVaelger = params.selector || 'input[type="file"]';
      const fv = await filVaelger(tab.id, raaVaelger, 'trigger-not-found');   // #131: samme vej som drop_file
      if (fv.svar) return fv.svar;
      const selector = fv.css;
      try {
        await debuggerAttach(tab.id);
        await omridsVis(kald, tab.id, port, { css: selector });   // #106 (et skjult filfelt har ingen boks og faar intet omrids)
        // Find the file input element
        const { result: nodeResult } = await cdpSend(tab.id, 'Runtime.evaluate', {
          expression: `(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return JSON.stringify({ found: false, error: 'File input not found: ' + ${JSON.stringify(selector)} });
            return JSON.stringify({ found: true, tag: el.tagName, type: el.type, accept: el.accept, multiple: el.multiple });
          })()`,
          returnByValue: true,
        });
        const info = JSON.parse(nodeResult.value);
        if (!info.found) {
          await debuggerDetach(tab.id);
          return info;
        }

        // Get the DOM node ID for the file input.
        //
        // MAALT 21/8: her stod `const { result: docResult } = await cdpSend(...)`.
        // Runtime.evaluate ovenfor svarer {result:{...}}, men DOM.getDocument svarer
        // {root:{...}} — moenstret var kopieret fra det ene kald til det andet. Saa
        // docResult var undefined, og vaerktoejet doede paa
        // "Cannot read properties of undefined (reading 'root')" ved HVERT eneste kald.
        // browser_upload_file kunne ikke uploade en fil paa nogen side overhovedet.
        const docResult = await cdpSend(tab.id, 'DOM.getDocument', {});
        if (!docResult?.root?.nodeId) {
          await debuggerDetach(tab.id);
          return { ok: false, error: 'DOM.getDocument returned no root element' };
        }
        const { nodeId } = await cdpSend(tab.id, 'DOM.querySelector', {
          nodeId: docResult.root.nodeId,
          selector: selector,
        });

        if (!nodeId) {
          await debuggerDetach(tab.id);
          return { found: false, error: 'Could not get DOM node for file input' };
        }

        // Set files on the input using CDP.
        // `file_path` accepteres som alias for `file`/`files` — praecis samme navne-faelde
        // som execute_script fik lukket i v1.26. Et forkert navn gav [undefined] og en
        // upload der saa ud til at lykkes.
        const files = Array.isArray(params.files) ? params.files
                    : [params.files || params.file || params.file_path].filter(Boolean);
        if (!files.length) {
          await debuggerDetach(tab.id);
          return { ok: false, error: 'No file given. Use `files` (array) or `file` (a single path).' };
        }
        // #67: samme fejlklasse som drop_file - en side, der laeser filen og rydder feltet, gav file-not-attached.
        const noegle = '__bmcp_upload_' + Math.random().toString(36).slice(2, 10);
        await evalAttached(tab.id, `(${armerFilSkiftISiden.toString()})(document.querySelector(${JSON.stringify(selector)}), ${JSON.stringify(noegle)})`).catch(() => {});
        await cdpSend(tab.id, 'DOM.setFileInputFiles', {
          nodeId: nodeId,
          files: files,
        });

        await debuggerDetach(tab.id);
        // Vaerktoejets egen dom SIDST, som i click og press_key: kvitteringen er ikke et bevis.
        const vedhaeftet = await laesVedhaeftedeFiler(tab.id, selector);
        const skift = await debuggerEval(tab.id, `(${laesFilSkiftISiden.toString()})(${JSON.stringify(noegle)})`)
          .then((j) => (j ? JSON.parse(j) : null)).catch(() => null);
        return fildSvar(vedhaeftet, files, { files: files, input: info }, skift);
      } catch (e) {
        try { await debuggerDetach(tab.id); } catch {}
        const filAdgang = await filAdgangsSvar(e.message);
        if (filAdgang) return { ok: false, ...filAdgang, ...await faneFelter(tab.id) };
        return { ok: false, error: e.message };
      } finally {
        await fjernFilMaerke(tab.id, fv);   // #131
      }
    }

    case 'reload_extension': {
      // MCP server signals that extension files were updated via npx
      // #133 (S9): en koerende optagelse afsluttes foerst med extension-update, saa filen har det optagne.
      if (optagelse) await optagelseSlut('extension-update');
      // Reload after a short delay to allow response to be sent
      setTimeout(() => chrome.runtime.reload(), 500);
      return { ok: true, message: 'Extension reloading in 500ms' };
    }

    default:
      throw new Error('Unknown method: ' + method);
  }
}

// ── CAPTCHA Detection & Solving Helpers ─────────────────────────────────────

// Koeres i siden (se detectCaptcha). Selvstaendig, saa den kan proeves uden en browser (test/captcha-fund.test.mjs).
function captchaFund() {
  const res = { found: false, types: [] };

  // 1.33 (privat rapport 2.2, MAALT af begge bedoemmere): en anchor-ramme med size=invisible (det usynlige maerke) blev
  // meldt som recaptcha_v2_checkbox, og navigate bad om browser_solve_captcha paa en side uden noget at loese. Nu er en
  // usynlig reCAPTCHA en oplysning (invisible), ikke et fund; et afkrydsningsfelt og en billedudfordring taeller kun,
  // naar de kan ses - reCAPTCHA indlaeser udfordringens ramme skjult paa forhaand.
  const kanSes = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10 || r.right + window.scrollX <= 0 || r.bottom + window.scrollY <= 0) return false;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (st.visibility === 'hidden' || st.visibility === 'collapse' || parseFloat(st.opacity) === 0) return false;
    }
    return true;
  };
  const ankre = [...document.querySelectorAll('iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/enterprise/anchor"]')];
  const usynligt = (f) => /[?&]size=invisible(&|$)/.test(f.getAttribute('src') || '');
  const recaptchaAnchor = ankre.find((f) => !usynligt(f) && kanSes(f));
  if (recaptchaAnchor) {
    res.found = true;
    res.types.push('recaptcha_v2_checkbox');
    const container = document.querySelector('.g-recaptcha');
    if (container) res.sitekey = container.getAttribute('data-sitekey');
  }

  // reCAPTCHA v2 — image challenge iframe
  const recaptchaChallenge = [...document.querySelectorAll('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"]')].find(kanSes);
  if (recaptchaChallenge) {
    res.found = true;
    if (!res.types.includes('recaptcha_v2_checkbox')) res.types.push('recaptcha_v2_image');
    res.types.push('recaptcha_v2_challenge_visible');
    // Get iframe dimensions for grid clicking
    const rect = recaptchaChallenge.getBoundingClientRect();
    res.challengeFrame = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  }

  // Usynlig reCAPTCHA (maerket eller en anchor med size=invisible): meldes, saa tilstedevaerelsen ikke skjules, men er
  // ikke et fund - der er intet at klikke.
  const usynlige = [];
  if (!recaptchaAnchor && !recaptchaChallenge && (document.querySelector('.grecaptcha-badge') || ankre.some(usynligt))) {
    usynlige.push('recaptcha');
  }

  // hCaptcha. R174 (Opus, MAALT i Chrome): et usynligt hCaptcha (data-size=invisible) gav found:true - samme klasse som 2.2.
  // Et fund kraever en ramme eller et felt, der kan ses; et usynligt felt taeller ikke.
  const hc = [...document.querySelectorAll('iframe[src*="hcaptcha.com"], .h-captcha')];
  if (hc.length) {
    if (hc.some((el) => kanSes(el) && el.getAttribute('data-size') !== 'invisible')) {
      res.found = true;
      res.types.push('hcaptcha');
      const container = document.querySelector('.h-captcha');
      if (container) res.sitekey = container.getAttribute('data-sitekey');
    } else usynlige.push('hcaptcha');
  }

  // Cloudflare Turnstile. R174 (Opus, MAALT i Chrome): et skjult Turnstile (appearance interaction-only) gav found:true.
  const ts = [...document.querySelectorAll('iframe[src*="challenges.cloudflare.com"], .cf-turnstile')];
  if (ts.length) {
    if (ts.some(kanSes)) {
      res.found = true;
      res.types.push('cloudflare_turnstile');
      const container = document.querySelector('.cf-turnstile');
      if (container) res.sitekey = container.getAttribute('data-sitekey');
    } else usynlige.push('turnstile');
  }
  if (usynlige.length) {
    res.invisible = usynlige;
    res.invisible_note = 'An invisible CAPTCHA (' + usynlige.join(', ') + ') is on this page: there is nothing to click, it checks the visit in the background. If the page still blocks you, ask the user with browser_ask_user.';
  }

  // Cloudflare challenge page (5-second interstitial)
  if (document.title.includes('Just a moment') || document.querySelector('#challenge-running')) {
    res.found = true;
    res.types.push('cloudflare_challenge_page');
    res.note = 'Cloudflare challenge page. It may clear by itself: wait 5-10 seconds with browser_wait and detect again, and if it does not clear, ask the user with browser_ask_user.';
  }

  // FunCaptcha / Arkose Labs
  const funcaptcha = document.querySelector('#FunCaptcha, iframe[src*="funcaptcha"], iframe[src*="arkoselabs"]');
  if (funcaptcha) {
    res.found = true;
    res.types.push('funcaptcha');
  }

  if (!res.found) res.note = res.invisible ? 'No CAPTCHA to solve on this page.' : 'No CAPTCHA detected on this page.';
  res.pageUrl = window.location.href;
  return res;
}

async function detectCaptcha(tabId) {
  try {
    await debuggerAttach(tabId);
    const { result } = await cdpSend(tabId, 'Runtime.evaluate', {
      expression: `(${captchaFund})()`,
      returnByValue: true,
    });
    await debuggerDetach(tabId);
    return result.value;
  } catch (e) {
    try { await debuggerDetach(tabId); } catch {}
    return { found: false, error: e.message };
  }
}

async function clickRecaptchaCheckbox(tabId) {
  try {
    await debuggerAttach(tabId);
    // Find the reCAPTCHA anchor iframe position
    const { result } = await cdpSend(tabId, 'Runtime.evaluate', {
      expression: `(() => {
        // 1.33 (2.2): aldrig det usynlige maerkes anchor - det er intet afkrydsningsfelt.
        const iframe = [...document.querySelectorAll('iframe[src*="recaptcha/api2/anchor"], iframe[src*="recaptcha/enterprise/anchor"]')]
          .find((f) => !/[?&]size=invisible(&|$)/.test(f.getAttribute('src') || ''));
        if (!iframe) return JSON.stringify({ found: false });
        const rect = iframe.getBoundingClientRect();
        // Checkbox is roughly at 27,30 inside the iframe (standard reCAPTCHA layout)
        return JSON.stringify({ found: true, x: rect.x + 27, y: rect.y + 30 });
      })()`,
      returnByValue: true,
    });
    const pos = JSON.parse(result.value);
    if (!pos.found) {
      await debuggerDetach(tabId);
      return { clicked: false, reason: 'reCAPTCHA checkbox iframe not found' };
    }

    // Click the checkbox using real mouse events
    await cdpSend(tabId, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: pos.x, y: pos.y,
    });
    await new Promise(r => setTimeout(r, 100 + Math.random() * 200));
    await dispatchTaalmodigt(tabId, {
      type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1,
    });
    await dispatchTaalmodigt(tabId, {
      type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1,
    });
    await debuggerDetach(tabId);
    return { clicked: true, position: pos, note: 'Checkbox clicked. Wait 2-3 seconds then re-detect to check if passed or image challenge appeared.' };
  } catch (e) {
    try { await debuggerDetach(tabId); } catch {}
    return { clicked: false, error: e.message };
  }
}

async function clickCaptchaGridCells(tabId, cells, grid) {
  // 8/10 (1.30.2 skive 1b): gitteret blev gaettet ud fra de valgte celler, saa et 4x4-gitter med fx [8]
  // blev klikket som 3x3. Agenten har lige set udfordringen paa sit skaermbillede og kan sige det selv.
  if (grid === null) grid = undefined; // null betyder udeladt (R39)
  // R40 (Astra): et decimalt indeks som 3.9 gav et klik uden for gitteret og clicked: true.
  if (!Array.isArray(cells) || cells.some(c => !Number.isInteger(c))) {
    return { clicked: false, error: `cells must be whole numbers (0-indexed grid cells), not ${JSON.stringify(cells)}` };
  }
  if (grid !== undefined && grid !== 3 && grid !== 4) {
    return { clicked: false, error: `grid must be 3 or 4 (the size of the image grid you see), not ${JSON.stringify(grid)}` };
  }
  try {
    await debuggerAttach(tabId);
    // Find the challenge iframe position and dimensions
    const { result } = await cdpSend(tabId, 'Runtime.evaluate', {
      expression: `(() => {
        const iframe = document.querySelector('iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"]');
        if (!iframe) return JSON.stringify({ found: false });
        const rect = iframe.getBoundingClientRect();
        return JSON.stringify({ found: true, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
      })()`,
      returnByValue: true,
    });
    const frame = JSON.parse(result.value);
    if (!frame.found) {
      await debuggerDetach(tabId);
      return { clicked: false, reason: 'Challenge iframe not found. Take a screenshot to verify CAPTCHA state.' };
    }

    // Determine grid size — reCAPTCHA uses 3x3 or 4x4 grids
    // The image grid starts ~100px from top of iframe, and is roughly square
    const gridTop = frame.y + 100;
    const gridLeft = frame.x + 14;
    const gridSize = frame.width - 28; // padding on each side
    const cols = grid ?? (cells.some(c => c >= 9) ? 4 : 3);
    const rows = cols;
    const cellSize = gridSize / cols;

    const maxCell = cols * rows - 1;
    // R39/R40: en celle uden for gitteret er en fejl i kaldet, ikke noget der tavst springes over -
    // med eller uden opgivet grid (indeks 16 er aldrig gyldigt, et negativt heller ikke).
    if (cells.some(c => c < 0 || c > maxCell)) {
      await debuggerDetach(tabId);
      return { clicked: false, error: `Cell indices ${JSON.stringify(cells.filter(c => c < 0 || c > maxCell))} do not fit a ${cols}x${rows} grid (valid range: 0-${maxCell})` };
    }
    const validCells = cells.filter(c => c >= 0 && c <= maxCell);
    if (!validCells.length) {
      await debuggerDetach(tabId);
      return { clicked: false, error: `All cell indices out of bounds. Grid is ${cols}x${rows}, valid range: 0-${maxCell}` };
    }

    const clicked = [];
    for (const cell of validCells) {
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      const x = Math.round(gridLeft + col * cellSize + cellSize / 2);
      const y = Math.round(gridTop + row * cellSize + cellSize / 2);

      // Human-like click with small random offset
      const ox = x + Math.round((Math.random() - 0.5) * cellSize * 0.3);
      const oy = y + Math.round((Math.random() - 0.5) * cellSize * 0.3);

      await cdpSend(tabId, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved', x: ox, y: oy,
      });
      await new Promise(r => setTimeout(r, 150 + Math.random() * 300));
      await dispatchTaalmodigt(tabId, {
        type: 'mousePressed', x: ox, y: oy, button: 'left', clickCount: 1,
      });
      await dispatchTaalmodigt(tabId, {
        type: 'mouseReleased', x: ox, y: oy, button: 'left', clickCount: 1,
      });
      await new Promise(r => setTimeout(r, 200 + Math.random() * 400));
      clicked.push({ cell, row, col, x: ox, y: oy });
    }

    await debuggerDetach(tabId);
    return {
      clicked: true,
      cells: clicked,
      grid: `${cols}x${rows}`,
      gridFrom: grid ? 'given' : 'guessed from the cell indices; pass grid: 3 or 4 to say which grid you see',
      note: 'Cells clicked. Take a screenshot to verify, then click the "Verify" / "Skip" button if needed.',
    };
  } catch (e) {
    try { await debuggerDetach(tabId); } catch {}
    return { clicked: false, error: e.message };
  }
}

// ── Start ───────────────────────────────────────────────────────────────────
ensureOffscreen().catch(console.error);

chrome.runtime.onStartup.addListener(() => ensureOffscreen().catch(console.error));
// onInstalled fyrer ved installation, opdatering OG ved "Genindlaes" paa
// chrome://extensions. I alle tre tilfaelde er koden aendret pr. definition, saa en
// overlevende bro er per definition forældet — uanset hvor villigt den svarer paa ping.
// MAALT 22/8: uden tvangen slog en genindlaesning aldrig igennem til broen, og
// udvikling krævede en fuld genstart af Chrome hver gang.
const VELKOMST_SIDE = 'https://browsermcp.dev/welcome/';
chrome.runtime.onInstalled.addListener(async (detaljer) => {
  // Foerst: aeldre udgaver gemte parametre (adgangskoder, cookie-vaerdier) i historikken.
  await rensHandlingslog();
  // ⛔ Ved en NY installation findes der ingen gammel bro at erstatte - den eneste bro er den
  // der lige nu er ved at blive bygget. At lukke den er praecis det der efterlod broen
  // halvdoed for en ny bruger (maalt 24/9). Saa ved installation: vent paa den, og faerdig.
  if (detaljer?.reason === 'install') {
    await ensureOffscreen().catch(console.error);
    // Stoetter-trappen: velkomstsiden aabnes EN gang, ved installation, og aldrig ellers (ikke ved opdatering, genindlaesning eller start, ikke mens en agent
    // arbejder). «See what's new» i popuppen peger paa udgivelsessiden paa GitHub (7.6), ikke hertil. Velkomstsiden er en almindelig side paa browsermcp.dev, og udvidelsen sender den
    // intet (ingen parametre i adressen). Lykkes det ikke, er det ligegyldigt for broen.
    try { await chrome.tabs.create({ url: VELKOMST_SIDE }); } catch (e) { console.warn('[BG] velkomstsiden kunne ikke aabnes:', e?.message || e); }
    return;
  }
  // Ved opdatering og genindlaesning ER den gamle bro foraeldet. Luk og byg gaar gennem koeen,
  // saa en halvfaerdig bro aldrig lukkes midt i sin opbygning (26/9).
  await chrome.storage.local.set({ offscreenGenskabt: 0, offscreenPauseTil: 0 });
  genbygOffscreen().catch(console.error);
});

// #133 (browser_recording): staar efter hovedlytteren - test/beskeder.test.mjs laeser den FOERSTE onMessage-lytter som mcp_command-lytteren.
// #133: offscreen sluttede selv (koderen, forbindelsen, serveren holdt ikke trit): loekken stopper, og synligheden ryddes.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'bmcp_rec_ended' || !erFraEgetOffscreen(sender)) return;
  if (optagelse && optagelse.id === msg.id) optagelseSlut(typeof msg.reason === 'string' ? msg.reason : 'ended', { fraOffscreen: true });
});

// ── 2.5c browser_download (start) ─────────────────────────────────────────────────────────────────────────────────────────────
// browser_download: one file out of the session's tab, written by the SERVER. The extension reads it out of Chrome in pieces and pushes each piece
// to the server (bmcp_dl_chunk -> offscreen -> `download_data`), so no copy of the file lives here. Four ways to the bytes:
//  - response: the tab's own request. Fetch is switched on for Document responses on THIS tab only while the call waits. A 2xx response (not 204/205) is taken
//    as a stream (Fetch.takeResponseBodyAsStream, IO.read in 1 MB pieces) when Chrome would save it itself (an attachment, a type it does not show, a click on an
//    <a download>), or when it is the tab's own navigation and a file: by address (url) whatever it is, like «Save link as»; by click (selector) when it is not a
//    page (text/html), like a PDF or an image the click opens in the tab. Every other response, and every redirect, goes on at once (Fetch.continueResponse).
//    After the last piece: IO.close, then Page.stopLoading (without it the tab's page stays stuck, measured), then Fetch.disable.
//  - data: and blob:. Chrome announces them with Page.downloadWillBegin (a data: address is decoded here; a blob is read inside the page, 1 MB at a time).
//    Chrome also saves its own copy of these in its download folder: the tool cannot stop that.
//  - What Chrome does without a word is refused with its own code: a download in a NEW tab (download-new-tab), a response Chrome starts to save without
//    pausing it (download-not-captured), a blob the page already revoked (blob-revoked).
// One download at a time in the browser. The armed state is kept in chrome.storage.session, so a restarted service worker switches Fetch off for the tab
// (a paused response would otherwise wait for ever), and every paused response has a hard deadline (DL.pauseFristMs).
const DL = {
  klikFristMs: 2000,      // after the clean-up: the call's own click is given this long to finish its check in the page
  stykke: 1048576,        // one IO.read, and one piece of a blob or a data: file
  loft: 104857600,        // 100 MB
  standardMs: 30000,      // timeout_ms default
  maksMs: 120000,         // timeout_ms at most
  pauseFristMs: 15000,    // a paused response is answered by then, or Fetch is switched off
  ioFristMs: 20000,       // one IO.read
  sendFristMs: 20000,     // one piece handed to the bridge (it waits for the socket itself for 15 s)
  nyFaneMs: 3000,         // a tab the page opened, and nothing taken meanwhile: download-new-tab
  naaedeMs: 300,          // Chrome started a download we did not get: wait this long for a paused response before saying so
  linkFristMs: 1500,      // a blob:/data: <a download> was clicked and Chrome announced nothing: read the link's own address
  oprydMs: 4000,          // the clean-up at the end is given this long in all
};
const DL_NOEGLE = 'bmcpDownloadArmeret';
let download = null;      // the one download in the browser: { id, port, tabId, ... }

// The media types Chrome shows itself (net/base/mime_util.cc), with the text types it does NOT show. Everything else is a file.
const DL_IKKE_VIST_TEKST = new Set(['text/calendar', 'text/x-calendar', 'text/x-vcalendar', 'text/vcalendar', 'text/vcard', 'text/x-vcard', 'text/directory',
  'text/ldif', 'text/qif', 'text/x-qif', 'text/x-csv', 'text/x-vcf', 'text/rtf', 'text/comma-separated-values', 'text/csv', 'text/tab-separated-values',
  'text/tsv', 'text/ofx', 'text/vnd.sun.j2me.app-descriptor']);
const DL_IKKE_VIST_BILLEDE = new Set(['image/tiff', 'image/tif', 'image/x-tiff', 'image/heic', 'image/heif', 'image/vnd.adobe.photoshop', 'image/x-photoshop',
  'image/psd', 'image/x-icns', 'image/jxl']);
const DL_VIST_PROGRAM = /^application\/(?:json|xml|xhtml\+xml|pdf|javascript|x-javascript|ecmascript|x-ecmascript)$/;

// The response header called `navn`, or null. Headers come as [{ name, value }].
function dlHoved(headers, navn) {
  const n = String(navn).toLowerCase();
  for (const h of Array.isArray(headers) ? headers : []) if (h && String(h.name).toLowerCase() === n) return String(h.value ?? '');
  return null;
}
// type/subtype in small letters, no parameters, or null.
function dlTypeAf(ct) {
  if (typeof ct !== 'string') return null;
  const t = ct.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(t) ? t : null;
}
// Does Chrome show this type itself? A response without a type is left to Chrome (it sniffs).
function dlErVisbar(typ) {
  if (!typ) return true;
  if (typ.startsWith('text/')) return !DL_IKKE_VIST_TEKST.has(typ);
  if (typ.startsWith('image/')) return !DL_IKKE_VIST_BILLEDE.has(typ);
  if (typ.startsWith('audio/') || typ.startsWith('video/')) return true;
  if (typ === 'multipart/x-mixed-replace') return true;
  return DL_VIST_PROGRAM.test(typ) || /\+(?:json|xml)$/.test(typ);
}
// A page: what a click that ends in it navigates to, so it is not a file. No type counts as a page (Chrome sniffs, and a page is the likelier).
function dlErSide(typ) {
  return !typ || typ === 'text/html' || typ === 'application/xhtml+xml' || typ === 'multipart/x-mixed-replace';
}
// The number of bytes the stream must give, or null. Chrome ends the stream with eof also when the connection dies, so only this shows a cut file.
// Content-Length counts the body as it is sent: with a Content-Encoding it is not what IO.read gives, and with a Transfer-Encoding it does not count.
function dlKendtLaengde(headers) {
  const laengde = (dlHoved(headers, 'content-length') || '').trim();
  const pakket = (dlHoved(headers, 'content-encoding') || '').trim().toLowerCase();
  if (!/^\d+$/.test(laengde) || (pakket && pakket !== 'identity') || dlHoved(headers, 'transfer-encoding') !== null) return null;
  return Number(laengde);
}
// Content-Disposition cut at the ';' that are not inside quotes.
function dlCdDel(s) {
  const dele = [];
  let nu = '';
  let citat = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (citat) {
      if (c === '\\' && i + 1 < s.length) { nu += c + s[++i]; continue; }
      if (c === '"') citat = false;
      nu += c;
      continue;
    }
    if (c === '"') { citat = true; nu += c; continue; }
    if (c === ';') { dele.push(nu); nu = ''; continue; }
    nu += c;
  }
  dele.push(nu);
  return dele;
}
function dlCitatAfpak(v) {
  const t = String(v).trim();
  if (!t.startsWith('"')) return t.split(/\s/)[0];
  let ud = '';
  for (let i = 1; i < t.length; i++) {
    if (t[i] === '\\' && i + 1 < t.length) { ud += t[++i]; continue; }
    if (t[i] === '"') break;
    ud += t[i];
  }
  return ud;
}
// filename* (RFC 8187): charset'language'percent-encoded. UTF-8 and ISO-8859-1 only; anything else is not used.
function dlRfc5987(v) {
  // (the quote and back-tick characters are written as \x27, \x22 and \x60 so that a source reader that looks for strings is not thrown off)
  const m = /^([A-Za-z0-9!#$%&+^_\x60{}~-]+)\x27[^\x27]*\x27(.*)$/.exec(String(v).trim().replace(/^\x22|\x22$/g, ''));
  if (!m) return null;
  const saet = m[1].toLowerCase();
  if (saet !== 'utf-8' && saet !== 'iso-8859-1') return null;
  const bytes = [];
  const r = m[2];
  for (let i = 0; i < r.length; i++) {
    if (r[i] === '%') {
      if (!/^[0-9A-Fa-f]{2}$/.test(r.slice(i + 1, i + 3))) return null;
      bytes.push(parseInt(r.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (r.charCodeAt(i) < 128) bytes.push(r.charCodeAt(i));
    else return null;
  }
  try { return new TextDecoder(saet === 'utf-8' ? 'utf-8' : 'iso-8859-1', { fatal: true }).decode(new Uint8Array(bytes)); } catch { return null; }
}
// { attachment, navn }: is it an attachment, and which file name does it carry (filename* before filename)? Chrome treats every disposition type
// except `inline` as an attachment, and so does this.
function dlCdNavn(cd) {
  if (typeof cd !== 'string' || !cd.trim()) return { attachment: false, navn: null };
  const dele = dlCdDel(cd);
  const typ = (dele.shift() || '').trim().toLowerCase();
  let stjerne = null;
  let almindelig = null;
  for (const d of dele) {
    const eq = d.indexOf('=');
    if (eq < 0) continue;
    const n = d.slice(0, eq).trim().toLowerCase();
    const v = d.slice(eq + 1);
    if (n === 'filename*' && stjerne === null) stjerne = dlRfc5987(v);
    else if (n === 'filename' && almindelig === null) almindelig = dlCitatAfpak(v);
  }
  return { attachment: typ !== '' && typ !== 'inline', navn: stjerne || almindelig || null };
}
// The last path segment of the response's address, percent-decoded: the name of last resort.
function dlUrlStump(adresse) {
  try {
    const sti = new URL(String(adresse)).pathname.split('/').filter(Boolean).pop() || '';
    try { return decodeURIComponent(sti); } catch { return sti; }
  } catch { return ''; }
}
function dlTekstTilB64(tekst) {
  const bytes = new TextEncoder().encode(String(tekst));
  let s = '';
  for (let i = 0; i < bytes.length; i += 24576) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 24576));
  return btoa(s);
}
function dlBytesTilB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 24576) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 24576));
  return btoa(s);
}
// The bytes behind a base64 text.
function dlB64Laengde(b64) {
  const t = String(b64);
  return Math.floor(t.length * 3 / 4) - (t.endsWith('==') ? 2 : t.endsWith('=') ? 1 : 0);
}
// A data: address: { type, base64, krop }. `krop` is the payload as it stands (still percent-encoded).
function dlDataAdresse(adresse) {
  const komma = adresse.indexOf(',');
  if (komma < 0) return null;
  const dele = adresse.slice(5, komma).split(';');
  return { type: (dele[0] || '').trim().toLowerCase() || 'text/plain', base64: dele.slice(1).some((x) => x.trim().toLowerCase() === 'base64'), krop: adresse.slice(komma + 1) };
}
// Percent-decoded bytes of a data: payload (what is not %XX is taken as UTF-8).
function dlProcentBytes(s) {
  const ud = [];
  const kodning = new TextEncoder();
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) { ud.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; continue; }
    const cp = s.codePointAt(i);
    if (cp > 0xffff) i++;
    for (const b of kodning.encode(String.fromCodePoint(cp))) ud.push(b);
  }
  return Uint8Array.from(ud);
}

// ── answers ──
function dlFejl(kode, note, ekstra = {}) {
  const e = new Error(note);
  e.dlKode = kode;
  e.dlEkstra = ekstra;
  return e;
}
function dlAfslag(d, kode, note, ekstra = {}) {
  const ud = { ok: false, error: kode, sent: d && d.sendt ? true : false, note };
  if (d && d.sidste) {
    if (Number.isInteger(d.sidste.status)) ud.status = d.sidste.status;
    if (d.sidste.type) ud.content_type = d.sidste.type;
  }
  if (d && d.tabId != null) ud.tab_id = d.tabId;
  return { ...ud, ...ekstra };
}
function dlFejlSvar(d, e) {
  if (e && e.dlKode) return dlAfslag(d, e.dlKode, e.message, e.dlEkstra || {});
  const t = String(e?.message || e);
  if (/detach|not attached|No tab with given id|Debugger is gone/i.test(t)) {
    return dlAfslag(d, 'debugger-detached', 'The debugger let go of the tab while the file came in (the person cancelled it, or the tab closed).');
  }
  return dlAfslag(d, 'download-failed', `Chrome could not hand over the file (${t.slice(0, 200)}).`);
}
function dlSlut(d, svar) {
  if (d.svar) return false;
  d.svar = svar;
  clearTimeout(d.ur);
  if (d.faerdigFn) d.faerdigFn(svar);
  return true;
}
function dlTidsfristSvar(d) {
  if (d.tager || d.dataVej) {
    return dlAfslag(d, 'download-timeout', `The file did not finish within the time given (${d.bytes || 0} bytes had come in). This tool saved nothing. Raise timeout_ms (at most ${DL.maksMs / 1000} s) for a slow server.`);
  }
  if (d.nyFane) return dlNyFaneSvar(d);
  const sidste = d.sidste ? ` The last response was ${d.sidste.status}${d.sidste.type ? ' ' + d.sidste.type : ''}${d.url === null && d.sidste.status >= 200 && d.sidste.status < 300 && d.sidste.status !== 204 && d.sidste.status !== 205 && dlErSide(d.sidste.type) ? ': a click that opens a page is a navigation, not a file' : ''}.` : '';
  const ramme = d.rammeFejl ? ` A frame in the page failed (${d.rammeFejl}); if the click sends the file into that frame, this is why.` : '';
  const bygget = d.selector !== null && !d.sidste
    ? ' A file the page builds itself (blob: or data:) may be saved by Chrome without telling this tool: check the download folder with the user, or read the data with browser_execute_script.' : '';
  return dlAfslag(d, 'no-download', `No file started to download within the time given.${sidste}${ramme}${bygget}`);
}
function dlNyFaneSvar(d) {
  return dlAfslag(d, 'download-new-tab', 'The page opened a new tab (new_tab_id in the answer is its id) for the file. Chrome saves a download in a new tab itself, in its download folder, ' +
    'and this tool cannot read that. Use a link or button that downloads in the same tab.', { new_tab_id: d.nyFane.tab_id });
}

// ── Chrome ──
// Straight to chrome.debugger (never through cdpSend, which attaches again): when the debugger lets go, the download ends.
function dlCdp(d, metode, params, fristMs) {
  return cdpMedFrist(d.tabId, metode, params, null, fristMs);
}
function dlCdpGlem(d, metode, params) {
  return Promise.resolve(dlCdp(d, metode, params, 5000)).catch(() => null);
}
// The one owner of Fetch on a tab (D24d). Switching Fetch on replaces the patterns already set and switching it off lets every pause go, so browser_download
// and the Basic auth login (basicUdfordret/basicSluk) never switch it themselves: each asks here, and this sends what the tab needs now, in one CDP call.
// Stateless: it looks at an armed download (not yet let go: fetchFri) and a login on the tab (basicFaner). No await before the send, so the call goes out
// at once and keeps its place in the order. Errors are thrown on; the caller decides whether to swallow them.
async function fetchStyr(tabId, fristMs = null) {
  const dl = basicDlArmeret(tabId) && !download.fetchFri;
  const login = basicFaner.get(tabId);
  if (!dl && !login) return cdpMedFrist(tabId, 'Fetch.disable', {}, null, fristMs);
  const dlMoenster = { resourceType: 'Document', requestStage: 'Response' };
  let params;
  if (login) {
    const patterns = [{ urlPattern: login.origin + '/*', resourceType: 'Document', requestStage: 'Request' }];
    if (dl) patterns.push(dlMoenster);
    params = { handleAuthRequests: true, patterns };
  } else {
    params = { patterns: [dlMoenster] };
  }
  return cdpMedFrist(tabId, 'Fetch.enable', params, null, fristMs);
}
function dlGemArmeret(d) {
  try { Promise.resolve(chrome.storage.session.set({ [DL_NOEGLE]: { id: d.id, tabId: d.tabId, siden: Date.now() } })).catch(() => {}); } catch { /* no session storage */ }
}
function dlGlemArmeret() {
  try { Promise.resolve(chrome.storage.session.set({ [DL_NOEGLE]: null })).catch(() => {}); } catch { /* no session storage */ }
}

// One piece to the server, through the bridge. The bridge answers when the socket has room again (it waits while more than 4 MB is queued), so this call
// IS the wait the design asks for. The first piece that cannot be delivered ends the download.
async function dlSend(d, o) {
  let ur;
  let r;
  try {
    r = await Promise.race([
      chrome.runtime.sendMessage({ type: 'bmcp_dl_chunk', id: d.id, port: d.port, gen: d.gen, seq: o.seq, data: o.data, end: o.end }),
      new Promise((ok) => { ur = setTimeout(() => ok({ ok: false, error: 'server-not-keeping-up' }), DL.sendFristMs); }),
    ]);
  } catch { r = { ok: false, error: 'connection-closed' }; } finally { clearTimeout(ur); }
  if (!r || r.ok !== true) {
    if (r && r.error === 'server-not-keeping-up') throw dlFejl('server-not-keeping-up', 'The server did not take the file as fast as it came in, so the download was stopped.');
    throw dlFejl('connection-closed', 'The connection to the server closed while the file came in, so the download was stopped.');
  }
}

// ── the response path ──
// Called for every Fetch.requestPaused on the tab while the call waits. The decision is made WITHOUT an await before d.tager is set, so two paused
// responses can never both be taken.
function dlPauset(d, p) {
  const rid = p && typeof p.requestId === 'string' ? p.requestId : null;
  if (!rid) return;
  const svar = (metode, params) => dlSvarPaaPause(d, rid, metode, params);
  if (d.svar || d.tager || d.dataVej) { svar('Fetch.continueResponse', { requestId: rid }); return; }
  const status = p.responseStatusCode;
  const adresse = p.request && typeof p.request.url === 'string' ? p.request.url : '';
  const linkSvar = d.link !== null && (adresse.split('#')[0] === d.link || (d.linkHop !== null && p.redirectedRequestId === d.linkHop));
  const hoved = d.hovedRamme == null || p.frameId == null || p.frameId === d.hovedRamme;
  // Only the download's own response (the main frame, or the link the call follows) may end the call with an error. Another frame's failure (an ad, a tracker)
  // goes on; it is kept for the time-out answer, because it may also be the hidden frame the click sent the download into.
  if (typeof p.responseErrorReason === 'string' && p.responseErrorReason) {
    svar('Fetch.continueRequest', { requestId: rid });
    if (!hoved && !linkSvar) { d.rammeFejl = p.responseErrorReason.slice(0, 80); return; }
    dlSlut(d, dlAfslag(d, 'navigation-failed', `The page could not be loaded (${p.responseErrorReason.slice(0, 80)}).`));
    return;
  }
  if (!Number.isInteger(status)) { svar('Fetch.continueRequest', { requestId: rid }); return; }   // a request-stage event: not asked for, let it through
  const typ = dlTypeAf(dlHoved(p.responseHeaders, 'content-type'));
  if (status >= 400 && !hoved && !linkSvar) { d.rammeFejl = status; svar('Fetch.continueResponse', { requestId: rid }); return; }
  d.sidste = { status, type: typ };
  if (status >= 400) {
    // By url the error page is not the person's choice: the response is dropped so the tab does not move to it.
    const behold = d.url !== null && hoved;
    if (behold) svar('Fetch.failRequest', { requestId: rid, errorReason: 'Aborted' }); else svar('Fetch.continueResponse', { requestId: rid });
    dlSlut(d, dlAfslag(d, 'http-error', `The server answered ${status} instead of a file.${behold ? ' The response was dropped, so the tab should stay on its page.' : ''}`));
    return;
  }
  if (linkSvar && status >= 300 && status < 400) d.linkHop = rid;
  if (status < 200 || status >= 300 || status === 204 || status === 205) { svar('Fetch.continueResponse', { requestId: rid }); return; }
  const cd = dlCdNavn(dlHoved(p.responseHeaders, 'content-disposition'));
  // An attachment or a type Chrome saves can come from any frame. The anchor's attribute applies only to its own response or the main frame.
  const ankerSvar = d.attr !== null && (linkSvar || (d.hovedRamme != null && p.frameId === d.hovedRamme));
  const gemmesAfChrome = cd.attachment || !dlErVisbar(typ) || ankerSvar;
  if (!gemmesAfChrome && !(hoved && (d.url !== null || !dlErSide(typ)))) { svar('Fetch.continueResponse', { requestId: rid }); return; }
  // 206 is a part of a file. It is taken only when the part is the whole of it (bytes 0 to the last of the total).
  if (status === 206) {
    const del = /^bytes 0-(\d+)\/(\d+)$/.exec((dlHoved(p.responseHeaders, 'content-range') || '').trim());
    if (!del || Number(del[1]) + 1 !== Number(del[2])) {
      svar('Fetch.continueResponse', { requestId: rid });
      dlSlut(d, dlAfslag(d, 'download-incomplete', 'The server sent only a part of the file (206 Partial Content), so this tool saved nothing.'));
      return;
    }
  }
  const laengde = Number(dlHoved(p.responseHeaders, 'content-length'));
  if (Number.isFinite(laengde) && laengde > DL.loft) {
    svar('Fetch.continueResponse', { requestId: rid });
    dlSlut(d, dlAfslag(d, 'download-too-large', `The file is ${Math.round(laengde / 1048576)} MB, over the ${DL.loft / 1048576} MB this tool carries. Chrome carries on with it itself ` +
      '(it saves it, see its download list, or shows it in the tab); this tool did not read it.', { bytes: laengde }));
    return;
  }
  d.tager = rid;
  d.cdNavn = cd.navn;
  if (!ankerSvar) d.attr = null;
  d.adresse = adresse;
  d.laengde = dlKendtLaengde(p.responseHeaders);
  d.forloeb = dlStroem(d, rid).catch((e) => { dlSlut(d, dlFejlSvar(d, e)); });
}
// Answers a paused response, with the hard deadline: when the answer does not come, Fetch is switched off (which lets every paused response go on).
function dlSvarPaaPause(d, rid, metode, params) {
  const ur = setTimeout(() => {
    d.fetchFri = true; fetchStyr(d.tabId, 5000).catch(() => null);
    dlSlut(d, dlAfslag(d, 'download-failed', 'Chrome did not take an answer for a paused response in time, so Fetch was switched off.'));
  }, DL.pauseFristMs);
  return Promise.resolve(dlCdp(d, metode, params, DL.pauseFristMs)).catch((e) => {
    if (metode === 'Fetch.continueResponse') return dlCdp(d, 'Fetch.continueRequest', { requestId: rid }, DL.pauseFristMs).catch(() => null);
    return null;
  }).finally(() => clearTimeout(ur));
}
async function dlStroem(d, rid) {
  const t = await dlCdp(d, 'Fetch.takeResponseBodyAsStream', { requestId: rid }, DL.pauseFristMs);
  const strom = t && typeof t.stream === 'string' ? t.stream : '';
  if (!strom) throw dlFejl('download-failed', 'Chrome gave no stream for the response.');
  d.stroem = strom;
  let seq = 0;
  let bytes = 0;
  for (;;) {
    if (d.svar) return;   // ended meanwhile (time, the person, the server, the debugger)
    const r = await dlCdp(d, 'IO.read', { handle: strom, size: DL.stykke }, DL.ioFristMs);
    if (d.svar) return;
    const b64 = r && r.base64Encoded === false ? dlTekstTilB64(r.data ?? '') : String((r && r.data) ?? '');
    const n = dlB64Laengde(b64);
    if (bytes + n > DL.loft) {
      throw dlFejl('download-too-large', `The file is over the ${DL.loft / 1048576} MB this tool carries (its length was not given), so the download was stopped.`, { bytes: bytes + n });
    }
    bytes += n;
    d.bytes = bytes;
    const eof = !!(r && r.eof === true);
    if (eof && d.laengde !== null && bytes !== d.laengde) {
      throw dlFejl('download-incomplete', `The website promised ${d.laengde} bytes and ${bytes} came (the connection ended early), so the download was stopped.`, { bytes });
    }
    if (n > 0 || eof) await dlSend(d, { seq: ++seq, data: n > 0 ? b64 : undefined, end: eof ? 'eof' : undefined });
    if (eof) break;
  }
  const navn = d.cdNavn || (d.attr ? d.attr : '') || dlUrlStump(d.adresse);
  dlSlut(d, { ok: true, bytes, filename: navn || null, content_type: (d.sidste && d.sidste.type) || 'application/octet-stream', source: 'response', status: d.sidste ? d.sidste.status : null, ...(d.laengde === null ? { length_checked: false } : {}) });
}

// ── data: and blob: ──
// Page.downloadWillBegin: Chrome has started a download. A response we took never gets here (measured); data: and blob: do; an http(s) one that
// we did not take is one Chrome started without pausing it.
function dlDownloadBegynder(d, p) {
  if (d.svar || d.tager || d.dataVej) return;
  const adresse = String(p && p.url ? p.url : '');
  if (/^data:/i.test(adresse)) { d.dataVej = true; d.forloeb = dlData(d, adresse, p).catch((e) => { dlSlut(d, dlFejlSvar(d, e)); }); return; }
  if (/^blob:/i.test(adresse)) { d.dataVej = true; d.forloeb = dlBlob(d, adresse, p).catch((e) => { dlSlut(d, dlFejlSvar(d, e)); }); return; }
  setTimeout(() => {
    if (d.svar || d.tager || d.dataVej) return;
    dlSlut(d, dlAfslag(d, 'download-not-captured', 'Chrome started a download that this tool could not take (it did not pause the response: a file the page shows itself, or a ' +
      'download with no document request). Chrome saves it in its download folder; this tool cannot read that.'));
  }, DL.naaedeMs);
}
async function dlData(d, adresse, p) {
  const a = dlDataAdresse(adresse);
  if (!a) throw dlFejl('download-failed', 'The data: address has no data.');
  const navn = (p && typeof p.suggestedFilename === 'string' && p.suggestedFilename) || d.attr || '';
  let sendt = 0;
  let seq = 0;
  if (a.base64) {
    let krop = a.krop;
    if (krop.includes('%')) krop = dlProcentBytes(krop).reduce((s, b) => s + String.fromCharCode(b), '');
    krop = krop.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(krop) || krop.length % 4 === 1) throw dlFejl('download-failed', 'The data: address is not valid base64.');
    krop = krop.replace(/-/g, '+').replace(/_/g, '/');
    while (krop.length % 4) krop += '=';
    if (dlB64Laengde(krop) > DL.loft) throw dlFejl('download-too-large', `The data: file is over the ${DL.loft / 1048576} MB this tool carries. Chrome saved its own copy; this tool did not read it.`);
    const bid = Math.floor(DL.stykke / 3) * 4;
    for (let i = 0; i < krop.length || (i === 0 && !krop.length); i += bid) {
      if (d.svar) return;
      const del = krop.slice(i, i + bid);
      const sidst = i + bid >= krop.length;
      if (del) sendt += dlB64Laengde(del);
      d.bytes = sendt;
      await dlSend(d, { seq: ++seq, data: del || undefined, end: sidst ? 'eof' : undefined });
      if (sidst) break;
    }
  } else {
    const bytes = dlProcentBytes(a.krop);
    if (bytes.length > DL.loft) throw dlFejl('download-too-large', `The data: file is over the ${DL.loft / 1048576} MB this tool carries. Chrome saved its own copy; this tool did not read it.`);
    for (let i = 0; i < bytes.length || i === 0; i += DL.stykke) {
      if (d.svar) return;
      const del = bytes.subarray(i, i + DL.stykke);
      const sidst = i + DL.stykke >= bytes.length;
      sendt += del.length;
      d.bytes = sendt;
      await dlSend(d, { seq: ++seq, data: del.length ? dlBytesTilB64(del) : undefined, end: sidst ? 'eof' : undefined });
      if (sidst) break;
    }
  }
  dlSlut(d, { ok: true, bytes: sendt, filename: navn || null, content_type: a.type, source: 'data', ...(d.fraLink ? { from_link: true } : {}) });
}
async function dlBlob(d, adresse, p) {
  const noegle = '__bmcp' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  d.blobNoegle = noegle;
  const hent = `(async () => { try { const r = await fetch(${JSON.stringify(adresse)}); const b = await r.blob(); ` +
    `Object.defineProperty(window, ${JSON.stringify(noegle)}, { value: b, configurable: true }); return { ok: true, size: b.size, type: b.type }; } ` +
    'catch (e) { return { ok: false }; } })()';
  const r = await dlCdp(d, 'Runtime.evaluate', { expression: hent, awaitPromise: true, returnByValue: true }, DL.ioFristMs);
  const v = r && r.result && r.result.value;
  if (!v || v.ok !== true) {
    throw dlFejl('blob-revoked', 'The page revoked the blob (or it could not be fetched) before it could be read. Chrome saved the file itself, in its download folder, and ' +
      'this tool cannot read that. Ask the page for the file in another way, or read it with browser_execute_script.');
  }
  if (!Number.isFinite(v.size) || v.size < 0) {
    throw dlFejl('download-failed', 'Chrome did not give a usable blob size. This tool did not read it.');
  }
  if (v.size > DL.loft) {
    throw dlFejl('download-too-large', `The blob is ${Math.round(Number(v.size) / 1048576)} MB, over the ${DL.loft / 1048576} MB this tool carries. Chrome saved it itself; this tool did not read it.`, { bytes: Number(v.size) });
  }
  let seq = 0;
  let sendt = 0;
  for (let off = 0; off < v.size || off === 0; off += DL.stykke) {
    if (d.svar) return;
    let del = '';
    if (v.size > 0) {
      const les = `new Promise((ok) => { const b = window[${JSON.stringify(noegle)}]; if (!b) return ok(null); const fr = new FileReader(); ` +
        `fr.onload = () => { const s = String(fr.result); ok(s.slice(s.indexOf(',') + 1)); }; fr.onerror = () => ok(null); fr.readAsDataURL(b.slice(${off}, ${off + DL.stykke})); })`;
      const s = await dlCdp(d, 'Runtime.evaluate', { expression: les, awaitPromise: true, returnByValue: true }, DL.ioFristMs);
      const t = s && s.result && s.result.value;
      if (typeof t !== 'string') throw dlFejl('download-failed', 'The blob could not be read in pieces.');
      del = t;
    }
    sendt += del ? dlB64Laengde(del) : 0;
    d.bytes = sendt;
    const sidst = off + DL.stykke >= v.size;
    await dlSend(d, { seq: ++seq, data: del || undefined, end: sidst ? 'eof' : undefined });
    if (sidst) break;
  }
  dlSlut(d, { ok: true, bytes: sendt, filename: (p && typeof p.suggestedFilename === 'string' && p.suggestedFilename) || d.attr || null,
    content_type: dlTypeAf(v.type) || 'application/octet-stream', source: 'blob', ...(d.fraLink ? { from_link: true } : {}) });
}

// ── the call ──
// The `download` command. `params`: id (the server's), selector or url, timeout_ms. Everything the call armed is undone in the finally, whatever the end.
async function dlKoer(port, params, modtaget, vagt, kald) {
  const id = typeof params.id === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(params.id) ? params.id : null;
  const selector = typeof params.selector === 'string' && params.selector.trim() ? params.selector : null;
  const url = typeof params.url === 'string' && params.url ? params.url : null;
  const ugyldig = (note) => ({ ok: false, error: 'invalid-argument', sent: false, note });
  if (!id) return ugyldig('The download has no valid id.');
  if ((selector === null) === (url === null)) return ugyldig('Give exactly one of selector or url.');
  if (url !== null && !/^https?:\/\//i.test(url)) return ugyldig('url must be an http or https address.');
  if (download) {
    return { ok: false, error: 'download-running', sent: false, note: 'A download is already running in this browser. One download at a time: wait for it to answer.' };
  }
  const tal = Number(params.timeout_ms);
  const ms = Number.isFinite(tal) ? Math.min(DL.maksMs, Math.max(1000, tal)) : DL.standardMs;
  const session = getSession(port);
  // The place is taken here, before the first await, so two starts never both get it.
  const d = { id, port, session, gen: session.gen ?? null, tabId: null, selector, url, attr: null, link: null, linkHop: null, sendt: false, tager: null, dataVej: false, svar: null, sidste: null, rammeFejl: null,
    nyFane: null, armeret: false, bytes: 0, stroem: null, blobNoegle: null, forloeb: null, cdNavn: null, adresse: '', ur: null, nyFaneUr: null, faerdigFn: null, klik: null, hovedRamme: null };
  d.faerdig = new Promise((ok) => { d.faerdigFn = ok; });
  download = d;
  try {
    let tab = null;
    if (selector !== null) {
      const aktiv = session.activeTabId;
      tab = aktiv != null && session.tabIds.has(aktiv) ? await chrome.tabs.get(aktiv).catch(() => null) : null;
      if (!tab) return dlAfslag(d, 'no-active-tab', 'This session has no active tab to click in. Open the page with browser_navigate first.', { sent: false });
      const adresse = String(tab.url || tab.pendingUrl || '');
      if (!adresse || OPT_IKKE_OPTAGBAR.test(adresse)) {
        return dlAfslag(d, 'page-not-downloadable', `This tab shows ${adresse ? adresse.split(':')[0] : 'an empty'}: page, which has nothing to click for a file. Open the page with browser_navigate first.`, { sent: false });
      }
    } else {
      tab = await getSessionTab(port, false);
    }
    d.tabId = tab.id;
    if (dialogFaner.get(tab.id)?.boks) {
      return dlAfslag(d, 'dialog-open', 'A JavaScript dialog is open on this tab. Answer it with browser_handle_dialog first.', { sent: false });
    }
    d.ur = setTimeout(() => dlSlut(d, dlTidsfristSvar(d)), Math.max(1000, ms - (Date.now() - modtaget)));
    dlLytterTil();
    try {
      await debuggerAttach(tab.id);
      if (d.svar) return d.svar;
      if (selector !== null) {
        const anker = await Promise.race([dlAttr(d, selector).catch(() => null), d.faerdig]);
        if (d.svar) return d.svar;
        if (anker) { d.attr = anker.navn; d.link = anker.href.split('#')[0]; d.anker = anker.href; }
      }
      // A file Chrome would show normally has to come from the main frame. If CDP provides no frame information, keep the existing fallback.
      d.hovedRamme = await Promise.resolve(dlCdp(d, 'Page.getFrameTree', {}, 2000)).then((r) => (r && r.frameTree && r.frameTree.frame && typeof r.frameTree.frame.id === 'string' ? r.frameTree.frame.id : null), () => null);
      if (d.svar) return d.svar;
      d.armeret = true;
      dlGemArmeret(d);
      await fetchStyr(d.tabId, DL.pauseFristMs);
    } catch (e) {
      return dlFejlSvar(d, e);
    }
    if (d.svar) return d.svar;
    if (selector !== null) {
      d.sendt = true;
      noterInput(port);   // a tab the click opens is «new» for browser_get_new_tab
      d.klik = Promise.resolve().then(() => dlKlik(port, selector, modtaget, vagt, kald)).then((r) => {
        // The click did not happen (no such element, covered, hidden ...): the answer says so. A click that went out and changed nothing is not this.
        if (r && r.ok === false && typeof r.error === 'string' && r.maybe_landed !== true && !d.tager && !d.dataVej && !d.sidste) {
          dlSlut(d, dlAfslag(d, 'click-failed', `The click did not happen: ${r.error.slice(0, 300)}`, { sent: false }));
        }
        if (r && r.ok !== false && /^(blob|data):/i.test(d.anker || '')) d.linkUr = setTimeout(() => dlFraLink(d), DL.linkFristMs);
      }, (e) => {
        if (!d.tager && !d.dataVej && !d.sidste) dlSlut(d, dlAfslag(d, 'click-failed', `The click did not happen: ${String(e?.message || e).slice(0, 300)}`, { sent: false }));
      });
    } else {
      d.sendt = true;
      Promise.resolve(dlCdp(d, 'Page.navigate', { url }, DL.maksMs + 5000)).then((r) => {
        const t = r && typeof r.errorText === 'string' ? r.errorText : '';
        if (t && !/ERR_ABORTED/.test(t) && !d.tager && !d.dataVej && !d.svar) dlSlut(d, dlAfslag(d, 'navigation-failed', `The page could not be loaded (${t.slice(0, 80)}).`));
      }).catch(() => {});
    }
    return await d.faerdig;
  } finally {
    await dlRyd(d);
    // The click of this call is still being checked in the page for a moment after the file was taken. That check clears the click guard's marks in the
    // page, so an answer before it is over lets it take the marks of the NEXT click (measured: «the guard was gone» in 15 of 15). It ends after the clean-up.
    if (d.klik) {
      let ur = null;
      await Promise.race([d.klik, new Promise((ok) => { ur = setTimeout(ok, DL.klikFristMs); })]);
      clearTimeout(ur);
    }
    dlLytterFra();
    if (download === d) download = null;
  }
}
// The link is <a download href=blob:|data:> and nothing was announced or paused: its address is the file.
function dlFraLink(d) {
  if (d.svar || d.tager || d.dataVej || d.sidste || d.nyFane) return;
  d.dataVej = true;
  d.fraLink = true;
  const laes = /^data:/i.test(d.anker) ? dlData : dlBlob;
  d.forloeb = laes(d, d.anker, null).catch((e) => { dlSlut(d, dlFejlSvar(d, e)); });
}
function dlKlik(port, selector, modtaget, vagt, kald) {
  return dispatchMetode(port, 'click', { selector }, modtaget, vagt, kald);
}
// The enclosing <a download> of the element the click will hit: its suggested name and the resolved address of its first request.
async function dlAttr(d, selector) {
  const el = await resolveElement(d.tabId, selector);
  if (!el || el.hidden || el.covered || !Number.isFinite(el.x) || !Number.isFinite(el.y)) return null;
  const v = await debuggerEval(d.tabId, `(() => { const e = document.elementFromPoint(${Number(el.x)}, ${Number(el.y)}); const a = e && e.closest ? e.closest('a[download]') : null; return a ? { navn: String(a.getAttribute('download') || ''), href: a.href } : null; })()`);
  return typeof v?.navn === 'string' && typeof v.href === 'string' ? v : null;
}
// What the call undoes at its end, in this order: the stream is closed, the page's stuck load is stopped (without Page.stopLoading the tab hangs after a taken
// response), the blob copy in the page is dropped, Fetch is switched off. The whole of it is given DL.oprydMs.
async function dlRyd(d) {
  clearTimeout(d.ur);
  clearTimeout(d.nyFaneUr);
  clearTimeout(d.linkUr);
  if (d.tabId == null || !d.armeret) return;
  const slut = Date.now() + DL.oprydMs;
  const frist = () => Math.max(300, slut - Date.now());
  const gem = (p) => Promise.resolve(p).catch(() => null);
  if (d.forloeb) await Promise.race([gem(d.forloeb), new Promise((ok) => setTimeout(ok, 500))]);
  if (d.stroem) await gem(dlCdp(d, 'IO.close', { handle: d.stroem }, frist()));
  if (d.tager) await gem(dlCdp(d, 'Page.stopLoading', {}, frist()));
  if (d.blobNoegle) await gem(dlCdp(d, 'Runtime.evaluate', { expression: `delete window[${JSON.stringify(d.blobNoegle)}]` }, frist()));
  d.fetchFri = true;
  await gem(fetchStyr(d.tabId, frist()));
  dlGlemArmeret();
}
// An abort from the server (it ended the download: size, disk, bad data, a connection that closed) or a stop from the person.
function dlAfbrydKommando(params) {
  const d = download;
  if (!d || (typeof params.id === 'string' && params.id !== d.id)) return { ok: true, running: false };
  const grund = typeof params.reason === 'string' && /^[a-z0-9-]{1,40}$/.test(params.reason) ? params.reason : 'stopped-by-server';
  dlSlut(d, dlAfslag(d, grund, 'The server ended the download (' + grund + ').'));
  return { ok: true, running: true };
}
// The debugger let go of a tab (Chrome did, or we did).
function dlFrakoblet(tabId, grund) {
  const d = download;
  if (!d || d.tabId !== tabId) return;
  dlSlut(d, grund === 'target_closed'
    ? dlAfslag(d, 'tab-closed', 'The tab closed while the file came in.')
    : dlAfslag(d, 'debugger-detached', 'The debugger let go of the tab while the file came in (the person cancelled it, or Chrome detached it).'));
}
// The person pressed «Stop all agents».
function dlStands() {
  if (download) dlSlut(download, dlAfslag(download, 'stopped-by-user', 'The person stopped all agents while the file came in.'));
}
// The listener is on only while a download call waits (it is added at the start of the call and taken off at the end), so the extension has one listener
// less for the debugger's events than it would with this one standing for good.
function dlLytter(source, metode, p) {
  const d = download;
  if (!d || !d.armeret || !source || source.tabId !== d.tabId || source.sessionId) return;
  if (metode === 'Fetch.requestPaused') dlPauset(d, p);
  else if (metode === 'Page.downloadWillBegin') dlDownloadBegynder(d, p);
}
function dlLytterTil() {
  if (!chrome.debugger.onEvent.hasListener(dlLytter)) chrome.debugger.onEvent.addListener(dlLytter);
}
function dlLytterFra() {
  try { chrome.debugger.onEvent.removeListener(dlLytter); } catch { /* nothing to take off */ }
}
// A tab the page opened while the call waits: Chrome saves a download there without an event the tool can see.
chrome.tabs.onCreated.addListener((tab) => {
  const d = download;
  if (!d || d.svar || d.nyFane || !tab || tab.openerTabId == null || tab.openerTabId !== d.tabId) return;
  d.nyFane = { tab_id: tab.id };
  d.nyFaneUr = setTimeout(() => { if (!d.svar && !d.tager && !d.dataVej) dlSlut(d, dlNyFaneSvar(d)); }, DL.nyFaneMs);
});
// A restarted service worker has no download in memory, but Chrome may still hold paused responses on the tab it armed: Fetch is switched off there.
Promise.resolve().then(() => chrome.storage.session.get(DL_NOEGLE)).then((r) => {
  const a = r && r[DL_NOEGLE];
  if (!a || typeof a.tabId !== 'number') return null;
  return Promise.resolve(chrome.debugger.sendCommand({ tabId: a.tabId }, 'Fetch.disable', {})).catch(() => {}).then(() => chrome.storage.session.set({ [DL_NOEGLE]: null }));
}).catch(() => {});
// ── 2.5c browser_download (slut) ──────────────────────────────────────────────────────────────────────────────────────────────

// ── Butiksopdatering, der venter paa tomgang ────────────────────────────────
// MAALT 28/11-2026 i en rigtig Chrome: butikken udleverede 1.33.0 fra 06.15, Chrome hentede den 07.18.35 og lagde den i
// «idle_install_info» med delay_install_reason 2 (vent paa tomgang) - og koerte stadig 1.31.0 over fire timer senere. Broen
// (offscreen-dokumentets WebSocket og hjerteslaget hvert minut) lader aldrig udvidelsen blive tom, og uden en lytter paa
// runtime.onUpdateAvailable venter Chrome saa til naeste genstart af browseren. Butikken var paa 1.33, brugeren ikke.
// Nu genindlaeser udvidelsen sig selv, naar ingen kommando koerer og ingen har koert i OPDATERING_STILLE_MS. Det er samme
// handling som reload_extension (npx-opdateringen), og onInstalled ('update') bygger broen paa ny bagefter. Den ventende
// version gemmes i storage.session, fordi service workeren kan blive suspenderet mellem haendelsen og tomgangen; hjerteslaget
// proever igen hvert minut. storage.session toemmes af Chrome ved genindlaesning, saa en opdatering udloeser én genindlaesning.
const OPDATERING_STILLE_MS = 30_000;
let kommandoerIGang = 0;
let sidsteKommandoSlut = 0;
let opdateringVenter = false;
let opdateringsUr = null;

function planlaegOpdatering(ms) {
  clearTimeout(opdateringsUr);
  opdateringsUr = setTimeout(() => { opdaterVedTomgang().catch(console.error); }, Math.max(1000, ms));
}
function kommandoStart() { kommandoerIGang++; }
function kommandoSlut() {
  kommandoerIGang = Math.max(0, kommandoerIGang - 1);
  sidsteKommandoSlut = Date.now();
  if (opdateringVenter && kommandoerIGang === 0) planlaegOpdatering(OPDATERING_STILLE_MS);
}

async function opdaterVedTomgang() {
  if (!opdateringVenter) {
    let gemt = null;
    try { ({ bmcpOpdateringVenter: gemt } = await chrome.storage.session.get({ bmcpOpdateringVenter: null })); } catch { return false; }
    if (!gemt) return false;
    opdateringVenter = true;
  }
  if (kommandoerIGang > 0) return false;   // kommandoSlut planlaegger naeste forsoeg
  // #133 (S9): en koerende optagelse taeller som arbejde (hoejst en time). optagelseSlut planlaegger naeste forsoeg.
  if (optagelse) return false;
  const stille = Date.now() - sidsteKommandoSlut;
  if (stille < OPDATERING_STILLE_MS) { planlaegOpdatering(OPDATERING_STILLE_MS - stille); return false; }
  clearTimeout(opdateringsUr);
  chrome.runtime.reload();
  return true;
}

chrome.runtime.onUpdateAvailable.addListener((detaljer) => {
  opdateringVenter = true;
  chrome.storage.session.set({ bmcpOpdateringVenter: String(detaljer?.version || '?') }).catch(console.error);
  opdaterVedTomgang().catch(console.error);
});

// Hjerteslag der genskaber offscreen-dokumentet hvis Chrome har ryddet det.
//
// FEJL RETTET 19/8: alarmen blev oprettet paa oeverste niveau ved HVER
// service-worker-opstart. chrome.alarms.create() med et navn der allerede
// findes NULSTILLER nedtaellingen — saa hvis workeren vaagnede oftere end
// hvert minut (hvilket den goer ved tab-events, beskeder, navigation),
// naaede alarmen aldrig at fyre. Resultat: offscreen-dokumentet doede, intet
// genskabte det, og forbindelsen til MCP-serveren kom aldrig tilbage foer
// nogen genindlaeste extensionen i haanden.
//
// Nu oprettes den kun hvis den ikke findes, saa nedtaellingen faar lov at
// loebe faerdig.
chrome.alarms.get('ensure-offscreen', (eksisterende) => {
  if (!eksisterende) {
    chrome.alarms.create('ensure-offscreen', {
      periodInMinutes: 1,
      delayInMinutes: 1,
    });
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ensure-offscreen') {
    ensureOffscreen().catch(console.error);
    opdaterVedTomgang().catch(console.error);
  }
  if (alarm.name.startsWith('frigiv-')) {
    const port = Number(alarm.name.slice('frigiv-'.length));
    // ── Hvorfor lageret laeses DIREKTE og ikke via restoreSessions() ─────────
    //
    // FUNDET AF REVIEW 7/9. Her stod `restoreSessions().then(...)`, og kommentaren
    // sagde at det var vaernet mod en genstartet service-worker. Den gjorde det
    // modsatte: `restoreSessions()` gendanner kun sessioner der har GYLDIGE FANER
    // (`if (validTabIds.size > 0)`) — og en tom session er praecis den her alarm
    // handler om. En MV3-worker suspenderes efter ~30 sekunder; fristen er paa fem
    // minutter, saa workeren er naesten altid frisk naar alarmen fyrer. Sessionen
    // blev derfor aldrig fundet, `if (!s) return` ramte, og porten blev holdt til
    // 4-timers-tomgangen — altsaa praecis den fejl frigivelsen skulle fjerne.
    //
    // restoreSessions() har god grund til ikke at genoplive doede sessioner (andre
    // kaldere vil ikke arve faner der ikke findes). Derfor rettes det HER.
    (async () => {
      const iHukommelsen = sessions.get(port);
      let gen = null;
      if (iHukommelsen) {
        if (iHukommelsen.tabIds.size > 0) return;   // den arbejder igen — lad den vaere
        gen = iHukommelsen.gen ?? null;
      } else {
        const { sessions: gemte } = await chrome.storage.local.get({ sessions: {} });
        const gemt = gemte[String(port)];
        if (!gemt) return;                          // sessionen er reelt vaek
        if ((gemt.tabIds || []).length > 0) return; // den arbejder igen
        gen = typeof gemt.gen === 'string' ? gemt.gen : null;
      }
      // 1.32 (S4): bestillingen gaelder den forbindelse, der ejede sessionen - ikke den, der har porten, naar beskeden naar frem.
      frivilligtFrigivet.set(port, gen);
      chrome.runtime.sendMessage({ type: 'terminate_mcp_session', port, gen }).catch(() => {});
    })().catch(() => {});
  }
});
