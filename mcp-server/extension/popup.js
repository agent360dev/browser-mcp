// ── Status ──────────────────────────────────────────────────────────────────

// mcpCount = agent clients on the socket. `sessions` = agents that have actually claimed a
// tab. They differ, and showing "Connected - 1 session" above "No active sessions" read as a
// contradiction at exactly the moment a new user checks whether the install worked.
function paintStatus(connected, count, sessionCount) {
  document.getElementById('dot').className = `dot ${connected ? 'on' : 'off'}`;
  document.getElementById('label').textContent = !connected
    ? 'Not connected - nothing on ports 9876-9895 yet'
    : sessionCount > 0
      ? `Connected - ${sessionCount} active session${sessionCount === 1 ? '' : 's'}`
      : `Connected - ready (${count} agent${count === 1 ? '' : 's'} listening)`;
  // The Chrome Web Store can only install the extension. If nothing is listening on
  // ports 9876-9895, the user almost certainly never ran the npx install - say so.
  document.getElementById('setup').classList.toggle('show', !connected);
  // Connected but idle: they got it working and now need to know what to say.
  document.getElementById('try').classList.toggle('show', connected && sessionCount === 0);
}

// #95 (30/11): en session beholdt af BROWSER_MCP_KEEP_TABS - paa sin egen port eller parkeret under en negativ noegle - har
// ingen forbindelse. Den taeller ikke som aktiv, og den vises som beholdt, ikke som «port -9876».
const levende = ([port, s]) => Number(port) > 0 && !(s && s.beholdt === true);

// Stoetter-trappens noegle og taerskler (A1-A3, se blokken laengere nede) staar HER, foer refreshStatus(): stjerne-hintet nedenfor
// spoerger vaelgStoetterKort, og den bruger dem. En const, der staar laengere nede, er i sin doede zone, hvis lagerets svar kommer i
// samme taek som kaldet - som i proeverne - og popuppen ville vaelte allerede ved foerste kald.
const STOETTER_KEY = 'bmcpStoetter';
const STOETTER_DAGE = 30 * 86400000;
const STOETTER_STJERNE_FRA = 25;
const STOETTER_OENSKE_FRA = 40;
const STOETTER_LOG_FULD = 50;

// Shown after the first successful connection until the user dismisses it.
// chrome.storage.local only. Nothing is fetched.
// 1.36: kun ét stjerne-spoergsmaal ad gangen, og et svar til det ene gaelder for begge:
//   - er stjernekortet (A1) det valgte kort, er hintet skjult;
//   - har brugeren svaret paa A1 (stjerne.svar: klik eller ikke-nu, eller «Don't ask again»), er hintet skjult;
//   - har brugeren afvist hintet (X), vaelges A1 ikke (vaelgStoetterKort faar starHintDismissed med).
// Hintet afgoeres af ÉT udtraek af lageret med alle noeglerne (r), ikke af to laesninger, der kan blive faerdige i hver sin raekkefoelge.
function stoetterValg(r) {
  return vaelgStoetterKort(r && r.actionLog, r && r[STOETTER_KEY], Date.now(), stoetterErMac(), Boolean(r) && r.starHintDismissed === true);
}

function stjerneHintSynlig(r) {
  if (!r || r.mcpConnected !== true || r.starHintDismissed === true) return false;
  const t = r[STOETTER_KEY] && typeof r[STOETTER_KEY] === 'object' ? r[STOETTER_KEY] : {};
  if (t.aldrig === true) return false;
  if (t.stjerne && typeof t.stjerne === 'object' && t.stjerne.svar) return false;
  return stoetterValg(r) !== 'stjerne';
}

// 1.37 (row 7.10): the «Rate it» link (Chrome Web Store reviews) sits inside #starHint, so this one rule shows and hides it with the star.
function paintStarHint(r) {
  document.getElementById('starHint').classList.toggle('show', stjerneHintSynlig(r));
}

function refreshStatus() {
  chrome.storage.local.get({ mcpConnected: false, mcpCount: 0, sessions: {}, starHintDismissed: false, actionLog: [], [STOETTER_KEY]: {} }, (result) => {
    paintStatus(result.mcpConnected === true, result.mcpCount || 0,
                Object.entries(result.sessions || {}).filter(levende).length);
    paintStarHint(result);
  });
}

refreshStatus();

// ── Sessions with tabs ─────────────────────────────────────────────────────

// R186: sessionens navn er agentens tekst (browser_set_group_label, #91), og fanernes adresser kommer fra websider - intet af det
// maa tolkes som HTML i popuppen.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function renderSessions() {
  chrome.storage.local.get({ sessions: {} }, ({ sessions }) => {
    const container = document.getElementById('sessions');
    const entries = Object.entries(sessions);

    if (!entries.length) {
      container.innerHTML = '<div class="empty">No tabs claimed yet</div>';
      return;
    }

    // Fetch tab info for each session
    const promises = entries.map(async ([port, session]) => {
      const tabInfos = [];
      for (const tabId of session.tabIds || []) {
        try {
          const tab = await chrome.tabs.get(tabId);
          const url = tab.url || '';
          const display = url.length > 40 ? url.slice(0, 40) + '…' : url;
          tabInfos.push(display);
        } catch {}
      }
      return { port, session, tabInfos };
    });

    Promise.all(promises).then(results => {
      container.innerHTML = results.map(({ port, session, tabInfos }) => {
        const color = session.color || 'blue';
        const tabHtml = tabInfos.length
          ? tabInfos.map(u => `<div>• ${esc(u)}</div>`).join('')
          : '<div>No tabs</div>';
        return `
          <div class="session-card color-${esc(color)}">
            <div class="session-header">${esc(session.label)} <span style="font-weight:normal;font-size:10px;color:#64748b">${levende([port, session]) ? `port ${esc(port)}` : 'kept for its client'}</span></div>
            <div class="session-tabs">${tabHtml}</div>
          </div>`;
      }).join('');
    });
  });
}

renderSessions();

// ── #133 (S8): a recording in progress ──────────────────────────────────────
// The service worker keeps one entry in chrome.storage.session while an agent records a tab. It shows here also for a tab in its
// own window, which has no group to carry the mark. Plain text only: the label is the agent's and the address the page's.
function renderRecording() {
  const el = document.getElementById('recording');
  if (!el || !chrome.storage || !chrome.storage.session) return;
  try {
    chrome.storage.session.get({ bmcpOptagelse: null }, (r) => {
      const o = r && r.bmcpOptagelse;
      if (!o || typeof o !== 'object') { el.hidden = true; el.textContent = ''; return; }
      const url = String(o.url || '');
      const since = Number.isFinite(o.since) ? new Date(o.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      el.textContent = `● Recording: ${String(o.label || 'an agent')} · ${url.length > 40 ? url.slice(0, 40) + '…' : url}` +
        `${since ? ` (since ${since})` : ''}. Stop all agents ends it; the video keeps what was recorded.`;
      el.hidden = false;
    });
  } catch (e) { /* no session storage in this context */ }
}
renderRecording();

// ── Action Log ──────────────────────────────────────────────────────────────

function renderLog() {
  chrome.storage.local.get({ actionLog: [] }, ({ actionLog }) => {
    const container = document.getElementById('log');
    if (!actionLog.length) {
      container.innerHTML = '<div class="empty">No actions yet</div>';
      return;
    }
    container.innerHTML = actionLog.slice(0, 30).map(entry => {
      const time = new Date(entry.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const cat = entry.category || 'safe';
      const cls = cat === 'sensitive' ? 'log-sensitive' : 'log-safe';
      // #106 (1.36): maalets synlige navn, naar «Show what the agent touches» er slaaet til - som tekst, aldrig som HTML.
      const navn = typeof entry.label === 'string' && entry.label ? `<span class="log-label">${esc(entry.label)}</span>` : '';
      return `<div class="log-entry"><span class="log-time">${time}</span><span class="log-method ${cls}">${esc(entry.method)}</span>${navn}<span class="log-session">${esc(entry.session)}</span></div>`;
    }).join('');
  });
}

renderLog();

// ── #106 (1.36): «Show what the agent touches» ──────────────────────────────
// When it is on, Chrome highlights the element just before a tool acts on it, in its own inspection layer (the page
// cannot see it), with the chosen pause before the action: none, 0.3 s or 1 s. The choice lives in chrome.storage.local
// (bmcpOmrids), so it holds across navigation, tab switches and restarts. Off until the user turns it on. The popup paints what
// storage says, never what it meant to write.
const OMRIDS_KEY = 'bmcpOmrids';
const OMRIDS_PAUSER = [0, 300, 1000];
function paintOmrids() {
  try {
    chrome.storage.local.get({ [OMRIDS_KEY]: null }, (r) => {
      const v = r && r[OMRIDS_KEY];
      const paa = document.getElementById('omridsPaa');
      const pause = document.getElementById('omridsPause');
      if (paa) paa.checked = Boolean(v && v.paa === true);
      if (pause) pause.value = String(v && OMRIDS_PAUSER.includes(v.pause) ? v.pause : 0);
      // The pause only matters while the switch is on, so the choice is greyed out while it is off.
      if (pause) pause.disabled = !(v && v.paa === true);
    });
  } catch (e) { /* no storage in this context */ }
}
function writeOmrids() {
  const paa = document.getElementById('omridsPaa');
  const pause = document.getElementById('omridsPause');
  const p = Number(pause && pause.value);
  try {
    chrome.storage.local.set({ [OMRIDS_KEY]: { paa: Boolean(paa && paa.checked), pause: OMRIDS_PAUSER.includes(p) ? p : 0 } }, paintOmrids);
  } catch (e) { paintOmrids(); }
}
paintOmrids();
for (const id of ['omridsPaa', 'omridsPause']) {
  const n = document.getElementById(id);
  if (n && n.addEventListener) n.addEventListener('change', writeOmrids);
}

// ── Stoetter-trappen (A1-A3) ────────────────────────────────────────────────
// Fire kort, hoejst ét ad gangen, og kun naar brugeren selv aabner popuppen: ingen prik paa ikonet, ingen besked, ingen taeller.
// Kortene laeser den handlingslog, udvidelsen allerede har (actionLog, de seneste 50 vaerktoejskald; logAction i background.js).
// Det eneste, der gemmes, er brugerens eget svar (bmcpStoetter: hvilket svar og hvornaar), lokalt i chrome.storage.local. Intet sendes.
//   A1 stjernekortet: loggen har mindst 25 linjer.   A2 tilmeldingen: efter klikket paa stjernen.
//   Oenske-kortet (1.39): efter et svar paa A2, ja eller nej, og naar loggen har mindst 40 linjer. Det kommer foer A3.
//   A3 Computer MCP: kun macOS, kun efter «No thanks» paa A2, og naar ALLE 50 linjer i loggen er nyere end det svar.
// «Not now» holder 30 dage; «Don't ask again» fjerner alle fire kort (oenske-linket i bunden bliver).
// (STOETTER_KEY og taerskelkonstanterne staar oeverst i filen, foer refreshStatus().)
//   Stjerne-hintet fra 1.35 (#starHint) og A1 deler ét spoergsmaal: A1 kommer ikke, hvis hintet er afvist (X), og hintet vises ikke,
//   mens A1 staar, eller efter et svar paa A1. Se stjerneHintSynlig() oeverst.

// Ren funktion: hvilket kort (stjerne | folg | oenske | mac) skal vises nu, ud fra loggen, brugerens svar, klokken og styresystemet? null = intet.
// hintAfvist: brugeren har afvist stjerne-hintet (starHintDismissed). Saa vaelges A1 ikke; de tre andre er uaendrede (de kraever et stjerne-klik).
function vaelgStoetterKort(log, tilstand, nu, erMac, hintAfvist) {
  const t = tilstand && typeof tilstand === 'object' ? tilstand : {};
  if (t.aldrig === true) return null;
  const poster = Array.isArray(log) ? log.filter(Boolean) : [];
  const hviler = (x) => Boolean(x) && x.svar === 'ikke-nu' && Number.isFinite(x.t) && nu - x.t < STOETTER_DAGE;
  const svar = (x) => (x && typeof x === 'object' ? x.svar : null);
  if (svar(t.stjerne) === 'klik' && !svar(t.folg)) return 'folg';
  if (svar(t.stjerne) !== 'klik' && !hviler(t.stjerne) && poster.length >= STOETTER_STJERNE_FRA && hintAfvist !== true) return 'stjerne';
  if (svar(t.stjerne) === 'klik' && svar(t.folg) && svar(t.oenske) !== 'klik' && !hviler(t.oenske) && poster.length >= STOETTER_OENSKE_FRA) return 'oenske';
  if (erMac === true && svar(t.folg) === 'nej' && Number.isFinite(t.folg.t) && svar(t.mac) !== 'set' && !hviler(t.mac)
    && poster.length >= STOETTER_LOG_FULD && poster.every((p) => Number(p.time) > t.folg.t)) return 'mac';
  return null;
}

const STOETTER_KORT = { stjerne: 'kortStjerne', folg: 'kortFolg', oenske: 'kortOenske', mac: 'kortMac' };

function stoetterErMac() {
  try { return typeof navigator !== 'undefined' && /Macintosh/.test(String(navigator.userAgent || '')); } catch { return false; }
}

function renderStoetter() {
  try {
    chrome.storage.local.get({ actionLog: [], [STOETTER_KEY]: {}, mcpConnected: false, starHintDismissed: false }, (r) => {
      try {
        const valgt = stoetterValg(r);
        for (const [navn, id] of Object.entries(STOETTER_KORT)) {
          const kort = document.getElementById(id);
          if (kort) kort.hidden = navn !== valgt;
        }
        paintStarHint(r);   // hintet afhaenger af kortet og af svarene: faerdigmalet fra samme udtraek som kortene
      } catch (e) { /* kortene er en ekstra: de maa aldrig vaelte resten af popuppen */ }
    });
  } catch (e) { /* ingen lager i denne kontekst */ }
}

// Gem brugerens svar og kald derefter videre. Aabner svaret en fane, sker det FOERST naar svaret er gemt: popuppen lukker, saa snart fanen faar fokus.
function gemStoetterSvar(aendr, saa) {
  const faerdig = () => { try { if (saa) saa(); } catch (e) { /* ignorer */ } };
  try {
    chrome.storage.local.get({ [STOETTER_KEY]: {} }, (r) => {
      try {
        const nu = r && r[STOETTER_KEY] && typeof r[STOETTER_KEY] === 'object' ? r[STOETTER_KEY] : {};
        chrome.storage.local.set({ [STOETTER_KEY]: aendr({ ...nu }) }, () => { renderStoetter(); faerdig(); });
      } catch (e) { faerdig(); }
    });
  } catch (e) { faerdig(); }
}

function aabnStoetterFane(url, baggrund) {
  try {
    if (chrome.tabs && chrome.tabs.create) { chrome.tabs.create(baggrund ? { url, active: false } : { url }); return; }
  } catch (e) { /* faldt tilbage til window.open */ }
  try { window.open(url, '_blank', 'noopener'); } catch (e) { /* ingen vinduer i denne kontekst */ }
}

function stoetterLyt(id, fn, haendelse = 'click') {
  try {
    const n = document.getElementById(id);
    if (n && n.addEventListener) n.addEventListener(haendelse, fn);
  } catch (e) { /* ignorer */ }
}

// «Star on GitHub», «Follow along» og «See it work» er rigtige links (de virker ogsaa uden dette script); her gemmes svaret foer fanen aabnes.
// Et midterklik sender auxclick, ikke click: det er ogsaa et svar, og fanen aabner i baggrunden, som browseren selv ville goere det.
function stoetterLink(id, url, aendr) {
  stoetterLyt(id, (e) => {
    if (e && e.preventDefault) e.preventDefault();
    gemStoetterSvar(aendr, () => aabnStoetterFane(url));
  });
  stoetterLyt(id, (e) => {
    if (!e || e.button !== 1) return;   // hoejreklik er ogsaa auxclick
    e.preventDefault();
    gemStoetterSvar(aendr, () => aabnStoetterFane(url, true));
  }, 'auxclick');
}
stoetterLink('stjerneGo', 'https://github.com/agent360dev/browser-mcp', (t) => ({ ...t, stjerne: { svar: 'klik', t: Date.now() } }));
stoetterLink('folgGo', 'https://browsermcp.dev/follow/#from-popup', (t) => ({ ...t, folg: { svar: 'folg', t: Date.now() } }));
stoetterLink('oenskeGo', 'https://github.com/agent360dev/browser-mcp/issues/new?template=wish.yml', (t) => ({ ...t, oenske: { svar: 'klik', t: Date.now() } }));
stoetterLink('macGo', 'https://computermcp.dev/#recording', (t) => ({ ...t, mac: { svar: 'set', t: Date.now() } }));
stoetterLyt('stjerneNu', () => gemStoetterSvar((t) => ({ ...t, stjerne: { svar: 'ikke-nu', t: Date.now() } })));
stoetterLyt('oenskeNu', () => gemStoetterSvar((t) => ({ ...t, oenske: { svar: 'ikke-nu', t: Date.now() } })));
stoetterLyt('macNu', () => gemStoetterSvar((t) => ({ ...t, mac: { svar: 'ikke-nu', t: Date.now() } })));
stoetterLyt('folgNej', () => gemStoetterSvar((t) => ({ ...t, folg: { svar: 'nej', t: Date.now() } })));
stoetterLyt('stjerneAldrig', () => gemStoetterSvar((t) => ({ ...t, aldrig: true })));
stoetterLyt('oenskeAldrig', () => gemStoetterSvar((t) => ({ ...t, aldrig: true })));
stoetterLyt('macAldrig', () => gemStoetterSvar((t) => ({ ...t, aldrig: true })));
renderStoetter();

// ── This Chrome profile (1.31, #58) ────────────────────────────────────────
// The name lets a server pick this profile (BROWSER_MCP_PROFILE). The background keeps it in chrome.storage.local and sends
// it to the bridge, which greets every connected server again with the new name - no connection is dropped.
const PROFILE_PATTERN = /^[A-Za-z0-9._-]{1,32}$/;
const profileNote = document.getElementById('profileNote');
const profileNoteText = profileNote.innerHTML;

function showIdentity(r) {
  if (!r || !r.ok) return;
  document.getElementById('instanceId').textContent = r.instance || 'not created yet';
  document.getElementById('profileName').value = r.profile || '';
}

chrome.runtime.sendMessage({ type: 'bmcp_identitet' }).then(showIdentity).catch(() => {});

document.getElementById('saveProfile').addEventListener('click', async () => {
  const name = document.getElementById('profileName').value.trim();
  if (name && !PROFILE_PATTERN.test(name)) {
    profileNote.className = 'fejl';
    profileNote.textContent = 'Not saved: use only letters, digits, dot, dash and underscore, up to 32 characters.';
    return;
  }
  try {
    const r = await chrome.runtime.sendMessage({ type: 'bmcp_saet_profil', profile: name });
    if (!r || !r.ok) throw new Error(r?.error || 'no answer');
    showIdentity(r);
    profileNote.className = '';
    profileNote.textContent = r.profile
      ? `Saved. A server with BROWSER_MCP_PROFILE=${r.profile} picks this profile, as long as no other profile has the same name.`
      : 'Saved without a name. A server with BROWSER_MCP_PROFILE set will not pick this profile.';
    setTimeout(() => { profileNote.className = ''; profileNote.innerHTML = profileNoteText; }, 6000);
  } catch (e) {
    profileNote.className = 'fejl';
    profileNote.textContent = `Not saved: ${e?.message || e}`;
  }
});

// ── Pairing (1.35, #188) ────────────────────────────────────────────────────
// A program that wants to pair shows up here; the user pastes the code the agent gave them. What this card shows is built from the extension's own
// state only: a port number, the first 8 characters of a server id, and the texts in this file. Nothing a server sent as text is ever shown, and
// the code goes through the background to the one bridge page (popup -> background -> bridge), never straight to a server.
const PAIR_TEXT = {
  'venter': 'Waiting for a code.',
  'sendt': 'Checking the code...',
  'forkert-kode': 'That code did not match. Check that you copied all of it from your agent, then paste it again.',
  'no-code': 'That program has no code ready right now. Ask your agent to use the browser again, then paste the new code.',
  'code-expired': 'That code has expired (codes last 10 minutes). Ask your agent for a new one.',
  'code-used': 'That code is used up. If you did not use it yourself, ask your agent for a new one.',
  'store-failed': 'The program could not save the pairing on this computer, so nothing was paired. Check that your home folder can be written to, then try again.',
  'kvittering-forkert': 'The program\'s answer to the pairing did not hold, so nothing was paired.',
  'gem-fejlede': 'Chrome could not save the pairing key in this browser, so nothing was paired. Try again.',
  'afvist': 'The program refused the pairing. Ask your agent for a new code and try again.',
};
const PAIR_FEJL = {
  'not-a-code': 'That does not look like a code. It has 12 letters and digits, like K7QX-3MWA-PZ9R.',
  'nothing-waiting': 'No program is waiting for a code right now. Ask your agent to use the browser, and it will give you one.',
  'refused': 'The extension did not accept that request.',
  'no-bridge': 'The Browser MCP bridge is not running. Press Reconnect below and try again.',
};

function pairingSend(besked) {
  try { return Promise.resolve(chrome.runtime.sendMessage({ type: 'bmcp_parring', ...besked })).catch(() => null); } catch { return Promise.resolve(null); }
}
const daysAgo = (ms) => {
  const d = Math.floor((Date.now() - Number(ms)) / 86400000);
  return !Number(ms) ? 'never' : d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

function renderPairing(r) {
  const venter = Array.isArray(r.venter) ? r.venter : [];
  const afviste = Array.isArray(r.afviste) ? r.afviste : [];
  const alarmer = Array.isArray(r.alarmer) ? r.alarmer : [];
  const udfald = Array.isArray(r.udfald) ? r.udfald : [];
  const servere = Array.isArray(r.servere) ? r.servere : [];
  const port = (x) => esc(Number.isInteger(x.port) ? x.port : '?');
  const id = (x) => esc(String(x.server || '').slice(0, 8));
  const rows = [];
  if (r.parret) rows.push(`<p class="ok">Paired. Browser MCP on port ${port(r.parret)} is connected.</p>`);
  // The key store cannot be read: say so, instead of "nothing on ports" and the install help (the extension closes every connection then).
  if (r.lagerfejl === true) {
    rows.push('<p class="warn">Chrome cannot read the pairing keys stored in this browser (its storage may be full or blocked), so Browser MCP cannot connect. ' +
      'Free some disk space, restart Chrome, then press Reconnect below.</p>');
  }
  for (const a of alarmer) rows.push(`<p class="warn">A program on port ${port(a)} claimed to be the Browser MCP server and was refused. Nothing was run.</p>`);
  for (const a of afviste) {
    // A connection with that very server id is proved right now: the offer comes from another program, so never advise «Remove» (it would let the
    // offer in on the next try). Only when the real server is not connected is «remove it first» the way after a reset.
    const bevistPaa = Number.isInteger(a.bevistPaa) ? a.bevistPaa : null;
    rows.push(`<p class="warn">A program on port ${port(a)} offered to pair as server ${id(a)}, but this Chrome is already paired with that server` +
      (bevistPaa !== null
        ? ` and Browser MCP with that id is connected on port ${esc(bevistPaa)} right now. Nothing was paired; do not remove it unless you reset Browser MCP yourself.</p>`
        : ', so nothing was paired. If you reset Browser MCP on purpose, remove that server below first.</p>'));
  }
  // A pairing that ended and closed its connection (the receipt did not hold, or the key could not be saved) keeps its row for a minute.
  for (const u of udfald) rows.push(`<p class="warn"><b>Port ${port(u)}</b>: ${esc(PAIR_TEXT[u.art] || PAIR_TEXT.afvist)}</p>`);
  if (venter.length && r.nylig) {
    // 4.3 (T6): already paired and proved within 30 days: a new request is a warning, with the port.
    rows.push('<p class="warn">This Chrome is already paired with Browser MCP on this computer. ' +
      venter.map((v) => `A program on port ${port(v)} asks to pair.`).join(' ') +
      ' Only paste a code if you just started Browser MCP in a container, a VM or as another user.</p>');
  }
  for (const v of venter) {
    rows.push(`<div class="waitrow"><b>Port ${port(v)}</b>${v.server ? ` · server ${id(v)}` : ''}: ${esc(PAIR_TEXT[v.art] || PAIR_TEXT.afvist)}</div>`);
  }
  document.getElementById('pairNotices').innerHTML = rows.join('');
  document.getElementById('pairForm').hidden = venter.length === 0;
  const note = document.getElementById('pairNote');
  if (pairNoteUntil && Date.now() > pairNoteUntil) { pairNoteUntil = 0; note.textContent = ''; }
  document.getElementById('pair').hidden = !(rows.length || note.textContent);
  if (venter.length) {
    // A connection that waits for a code is not "nothing on ports 9876-9895": the install help would only confuse here.
    document.getElementById('label').textContent = 'Waiting for a pairing code';
    document.getElementById('setup').classList.toggle('show', false);
  }
  if (r.lagerfejl === true) {
    document.getElementById('label').textContent = 'Cannot read the pairing keys';
    document.getElementById('setup').classList.toggle('show', false);
  }
  // Nothing waits and the keys can be read: the status line goes back to what the bridge reports. Without this the line kept saying
  // «Waiting for a pairing code» (red dot) under a green «Paired» until the popup was opened again (seen 5/12-2026 in the 1.35 popup).
  if (!venter.length && r.lagerfejl !== true) refreshStatus();

  document.getElementById('pairedBox').hidden = servere.length === 0;
  document.getElementById('pairedList').innerHTML = servere.map((s) => (
    `<div class="paired-card"><span>Server <b>${id(s)}</b><br>${s.port ? `connected on port ${port(s)}` : 'not connected now'} · proved ${esc(daysAgo(s.senest))}</span>` +
    `<button data-fjern="${id(s)}">Remove</button></div>`)).join('');
  // Nothing is said about Chrome clearing the pairing on a full disk: navigator.storage.persist() answers false in a fresh profile even with unlimitedStorage (measured in
  // Chrome for Testing 153), so a fixed warning would go to every user. A pairing that is really lost needs no text: the extension has no key, the server offers a
  // pairing (no_key), and the row «Waiting for a code» with the code field is there.
}

let pairNoteUntil = 0;
function pairNote(tekst) {
  document.getElementById('pairNote').textContent = tekst;
  pairNoteUntil = Date.now() + 8000;
  document.getElementById('pair').hidden = false;
}

// The card is refreshed when the popup opens, when the bridge reports a change (chrome.storage), and every 1.5 s while a program waits for a
// code or a code was just sent. When nothing waits, nothing polls: the popup does not keep a timer running for nobody.
// At most one refresh is planned at a time: a newer plan turns every older timer into a no-op, so a change from the bridge, a sent code,
// Remove or Reconnect never starts a second 1.5 s chain beside the running one (review 5/12-2026: three Reconnects gave four chains).
let pairWaiting = false;
let pairPlan = 0;
async function refreshPairing() {
  const r = await pairingSend({ op: 'status' });
  if (r && r.ok) { pairWaiting = Array.isArray(r.venter) && r.venter.length > 0; renderPairing(r); }
  return r;
}

function planPairing() {
  const denne = ++pairPlan;
  setTimeout(() => { if (denne === pairPlan) pairingLoop(); }, 1500);
}

function pairingLoop() {
  refreshPairing().then(() => { if (pairWaiting || Date.now() < pairNoteUntil) planPairing(); }, () => {});
}

async function submitPairingCode() {
  const field = document.getElementById('pairCode');
  const r = await pairingSend({ op: 'kode', kode: field.value });
  if (r && r.ok) { field.value = ''; pairNote('Code sent. Checking it...'); }
  else pairNote(PAIR_FEJL[r && r.fejl] || PAIR_FEJL['no-bridge']);
  pairingLoop();
}

document.getElementById('pairGo').addEventListener('click', submitPairingCode);
document.getElementById('pairCode').addEventListener('keydown', (e) => (e && e.key === 'Enter' ? submitPairingCode() : undefined));
document.getElementById('pairedList').addEventListener('click', async (e) => {
  const knap = e && e.target && e.target.closest ? e.target.closest('button[data-fjern]') : null;
  if (!knap) return;
  const r = await pairingSend({ op: 'fjern', server: knap.dataset ? knap.dataset.fjern : '' });
  pairNote(r && r.ok ? 'Removed. This program will not pair by itself again; to pair it, paste a new code from your agent.' : 'Could not remove that server.');
  pairingLoop();
});
// The bridge writes how many connections wait for a code (mcpVenter), how many are proved (mcpCount) and whether one is up (mcpConnected)
// into chrome.storage.local.
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes && ('mcpVenter' in changes || 'mcpCount' in changes || 'mcpConnected' in changes)) pairingLoop();
    if (area === 'session' && changes && 'bmcpOptagelse' in changes) renderRecording();   // #133
    if (area === 'session' && changes && 'bmcpHemmelig' in changes) secretLoop();   // 1.37: a card appeared or ended
  });
} catch (e) { /* no change events in this context */ }
pairingLoop();

// ── «Godkend login» (1.37, row 2.5b) ───────────────────────────────────────────────────────────────────────
// An agent asked for a password or a code (browser_fill_secret). The card shows the page's origin (as Chrome reports it), the field's name
// (the page's own words), and the agent's reason, marked as the agent's text. The person types the value in the password field below, and
// the background writes it into the page's field. Everything is shown with textContent, never as HTML. The value goes to the background
// only (popup -> background, a message inside the extension), is cleared from the field at once, and is never kept, logged or echoed.
const SECRET_FEJL = {
  'stale': 'That request is gone: it was answered, it expired, or the page changed. Nothing was filled.',
  'expired': 'That request expired. Nothing was filled. Ask your agent to try again.',
  'page-changed': 'The page changed, so nothing was filled. Ask your agent to try again.',
  'rejected': 'The page emptied the field again: it did not accept the value.',
  'closed': 'The request ended before it was filled. Nothing was filled.',
  'too-early': 'One moment, then press Fill again.',
  'bad-value': 'Type the value first.',
  'refused': 'The extension did not accept that request.',
};
let secretId = null;
let secretArt = 'udfyld';   // 'noeglering' for a keychain card
let secretPlan = 0;
let secretNoteUntil = 0;
const secretEl = (id) => document.getElementById(id);
// The value box is shared by the 2.5 card and the login card. A login card names it «Password» (placeholder and aria-label); a card of any other kind gets back what popup.html has.
const secretValueNavn = { placeholder: secretEl('secretValue').placeholder, ariaLabel: secretEl('secretValue').ariaLabel };

function secretNote(tekst) {
  secretEl('secretNote').textContent = tekst;
  secretNoteUntil = tekst ? Date.now() + 8000 : 0;
  secretEl('secret').hidden = !(tekst || secretId);
}

function renderSecret(r) {
  const k = r && r.ok && r.kort && typeof r.kort === 'object' ? r.kort : null;
  const kort = secretEl('secretCard');
  if (!k) {
    // No card: the field is emptied and hidden, whatever was typed in it is gone.
    secretId = null;
    secretArt = 'udfyld';
    secretEl('secretValue').value = '';
    secretEl('secretAuthUser').value = '';
    secretEl('secretAuthPart').hidden = true;
    kort.hidden = true;
    const venter = r && r.ok && Number(r.pauseIndtil) > Date.now();
    if (venter && !secretEl('secretNote').textContent) secretNote('You refused a request a moment ago, so the next one waits a little.');
    secretEl('secret').hidden = !secretEl('secretNote').textContent;
    return;
  }
  if (k.id !== secretId) {
    // A new card: an empty field and a short wait before Fill works (the background keeps the same wait).
    secretId = k.id;
    secretEl('secretValue').value = '';
    secretEl('secretAuthUser').value = '';
    secretEl('secretNote').textContent = '';
  }
  secretEl('secretOrigin').textContent = String(k.origin || '');
  secretEl('secretField').textContent = String(k.felt || '');
  secretEl('secretReason').textContent = String(k.grund || '');
  // The kinds of card share the page, the timer and Refuse; the rest is shown for one kind only.
  // 1.37 (row 2.4, T8): a Basic auth card comes from the site itself, not from an agent: no field name and no words of an agent, but a user name.
  secretArt = k.art === 'noeglering' ? 'noeglering' : k.art === 'basic-auth' ? 'basic-auth' : 'udfyld';
  const nogle = secretArt === 'noeglering';
  const login = secretArt === 'basic-auth';
  secretEl('secretAuthPart').hidden = !login;
  secretEl('secretAuthRealm').textContent = login ? String(k.realm || '') : '';
  secretEl('secretTitle').textContent = login ? 'A site asks you to log in' : nogle ? 'An agent asks to save a key in your keychain' : 'An agent asks you to type a secret';
  secretEl('secretValue').placeholder = login ? 'Password' : secretValueNavn.placeholder;
  secretEl('secretValue').ariaLabel = login ? 'Password' : secretValueNavn.ariaLabel;
  secretEl('secretFieldLine').hidden = login;
  secretEl('secretReasonLabel').hidden = login;
  secretEl('secretReason').hidden = login;
  secretEl('secretFillPart').hidden = nogle;
  secretEl('secretKeyPart').hidden = !nogle;
  secretEl('secretFill').hidden = nogle;
  secretEl('secretSave').hidden = !nogle;
  secretEl('secretNever').textContent = nogle
    ? 'browser_secret_to_keychain never puts the value in its answer or its logs. browser_snapshot hides what looks like a key, so an agent that finds the element with it does not see the value; a key it does not recognize (for example one under 20 characters in a field, or one in the address or title of the page itself) can still stand there. An agent that reads the page with browser_get_page_content or a screenshot sees the key.'
    : login ? 'Your user name and password go to the site only. The agent never sees them.'
    : 'The agent never sees what you type.';
  if (nogle) {
    const n = k.nogle && typeof k.nogle === 'object' ? k.nogle : {};
    secretEl('secretKeyView').textContent = `${String(k.visning || '')} (${Number(k.laengde) || 0} characters)`.trim();
    secretEl('secretKeyName').textContent = `${String(n.service || '')} / ${String(n.konto || '')}`;
    secretEl('secretKeyExists').textContent = k.findes === 'ours'
      ? 'An item with this name made by Browser MCP exists: Replace overwrites it.'
      : 'No item with this name exists yet.';
    secretEl('secretSave').textContent = k.findes === 'ours' ? 'Replace' : 'Save';
  }
  const sek = Math.max(0, Math.ceil((Number(k.udloeb) - Date.now()) / 1000));
  secretEl('secretTimer').textContent = `Expires in ${Math.floor(sek / 60)}:${String(sek % 60).padStart(2, '0')}.`;
  const venter = Date.now() < Number(k.spaerretIndtil);
  secretEl('secretFill').disabled = venter || k.udfylder === true;
  secretEl('secretSave').disabled = venter || k.udfylder === true;
  if (venter) setTimeout(() => { if (secretId === k.id) refreshSecret(); }, Math.max(50, Number(k.spaerretIndtil) - Date.now() + 20));
  kort.hidden = false;
  secretEl('secret').hidden = false;
}

function secretSend(besked) {
  try { return Promise.resolve(chrome.runtime.sendMessage({ type: 'bmcp_hemmelighed', ...besked })).catch(() => null); } catch { return Promise.resolve(null); }
}
async function refreshSecret() {
  const r = await secretSend({ op: 'status' });
  if (r && r.ok) renderSecret(r);
  return r;
}
// While a card is open (or a note is showing) the popup asks once a second; with nothing to show it does not ask again, and it never keeps a timer for nobody.
function secretLoop() {
  const denne = ++secretPlan;
  refreshSecret().then(() => {
    if (denne === secretPlan && (secretId || Date.now() < secretNoteUntil)) setTimeout(() => { if (denne === secretPlan) secretLoop(); }, 1000);
  }, () => {});
}

async function secretFill() {
  const felt = secretEl('secretValue');
  const brugerFelt = secretEl('secretAuthUser');
  const id = secretId;
  const login = secretArt === 'basic-auth';
  const v = felt.value;
  const bruger = login ? brugerFelt.value : '';
  if (!id) return;
  if (!v) { secretNote(SECRET_FEJL['bad-value']); return; }
  felt.value = '';   // gone from the popup at once; it is put back only when the background says «one moment»
  brugerFelt.value = '';
  secretEl('secretFill').disabled = true;
  // 1.37 (row 2.4, T8): a Basic auth card also sends the user name; the background hands both to Chrome and to nobody else.
  const r = await secretSend(login ? { op: 'udfyld', id, brugernavn: bruger, vaerdi: v } : { op: 'udfyld', id, vaerdi: v });
  if (r && r.ok) { secretNote(login ? 'Sent to the site. Your agent does not see it.' : 'Filled in the page. Your agent was told it worked, not what you typed.'); }
  else if (r && r.fejl === 'too-early') { felt.value = v; if (login) brugerFelt.value = bruger; secretNote(SECRET_FEJL['too-early']); }
  else if (login && r && r.fejl === 'bad-value') secretNote('Type the password. The user name cannot contain a colon (:).');
  else secretNote(SECRET_FEJL[r && r.fejl] || SECRET_FEJL.refused);
  secretLoop();
}
// «Save» / «Replace»: the id only. The value is not in the popup at all (the extension has held it since before the card).
async function secretSave() {
  const id = secretId;
  if (!id || secretArt !== 'noeglering') return;
  secretEl('secretSave').disabled = true;
  const r = await secretSend({ op: 'gem', id });
  if (r && r.ok) secretNote('Sent to your keychain. Your agent is told whether it was saved, not what the value is.');
  else if (r && r.fejl === 'too-early') secretNote(SECRET_FEJL['too-early'].replace('Fill', secretEl('secretSave').textContent || 'Save'));   // the button says Replace when the name is taken by one of ours
  else secretNote((SECRET_FEJL[r && r.fejl] || SECRET_FEJL.refused).replace('Nothing was filled.', 'Nothing was saved.'));
  secretLoop();
}
async function secretRefuse() {
  const id = secretId;
  if (!id) return;
  const nogle = secretArt === 'noeglering';
  const login = secretArt === 'basic-auth';
  secretEl('secretValue').value = '';
  secretEl('secretAuthUser').value = '';
  const r = await secretSend({ op: 'afvis', id });
  secretNote(r && r.ok ? (nogle ? 'Refused. Nothing was saved.' : login ? 'Refused. The site was not logged in to.' : 'Refused. Nothing was filled.') : (SECRET_FEJL[r && r.fejl] || SECRET_FEJL.refused));
  secretLoop();
}
secretEl('secretFill').addEventListener('click', secretFill);
secretEl('secretSave').addEventListener('click', secretSave);
secretEl('secretRefuse').addEventListener('click', secretRefuse);
secretEl('secretValue').addEventListener('keydown', (e) => (e && e.key === 'Enter' && !secretEl('secretFill').disabled ? secretFill() : undefined));
secretLoop();

// ── Buttons ─────────────────────────────────────────────────────────────────

// ── Stop all agents (1.35) ──────────────────────────────────────────────────
// One switch for every agent: while it is set, the extension answers every command with paused-by-user and sends nothing
// to the browser. It lives in chrome.storage.local, so it holds across a restart of the extension's service worker.
const PAUSE_KEY = 'bmcpPauset';
// Stop and Resume are two buttons in two places, so a double click on Stop cannot land on Resume; Resume also ignores
// clicks for a moment after a stop. The popup always paints what storage says, never what it meant to write: if the
// write failed, it must not say "stopped" while agents still run.
let stoppedAt = 0;
function paintStop(paused) {
  document.getElementById('stopbar').className = paused ? 'stopbar paused' : 'stopbar';
  document.getElementById('stopNote').hidden = !paused;
  document.getElementById('stopAll').hidden = paused;
  document.getElementById('resumeAll').hidden = !paused;
}
function readStop(then) {
  chrome.storage.local.get({ [PAUSE_KEY]: null }, (r) => {
    const failed = Boolean(chrome.runtime && chrome.runtime.lastError) || !r;
    then(Boolean(!failed && r[PAUSE_KEY] && typeof r[PAUSE_KEY].siden === 'number'), failed);
  });
}
function writeStop(value) {
  document.getElementById('stopError').hidden = true;
  chrome.storage.local.set({ [PAUSE_KEY]: value }, () => {
    const failed = Boolean(chrome.runtime && chrome.runtime.lastError);
    readStop((paused, readFailed) => {
      paintStop(paused);
      document.getElementById('stopError').hidden = !(failed || readFailed || paused !== Boolean(value));
    });
  });
}
readStop((paused) => paintStop(paused));
document.getElementById('stopAll').addEventListener('click', () => { stoppedAt = Date.now(); writeStop({ siden: Date.now() }); });
document.getElementById('resumeAll').addEventListener('click', () => { if (Date.now() - stoppedAt < 700) return; writeStop(null); });

document.getElementById('reconnect').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reconnect' });
  document.getElementById('label').textContent = 'Reconnecting…';
  setTimeout(() => {
    // Through the pairing status, not straight to the stored count: «Cannot read the pairing keys» and «Waiting for a pairing code» are what
    // the card asks the user to act on, and painting «nothing on ports» over them sent the user to the install help (review 5/12-2026).
    // Only when the bridge does not answer is the stored status shown.
    refreshPairing().then((r) => { if (!(r && r.ok)) refreshStatus(); else if (pairWaiting) planPairing(); }, () => refreshStatus());
    renderSessions();
  }, 3000);
});

document.getElementById('copyCmd').addEventListener('click', (e) => {
  navigator.clipboard.writeText(document.getElementById('setupCmd').textContent.trim());
  e.target.textContent = 'Copied!';
  setTimeout(() => { e.target.textContent = 'Copy command'; }, 1500);
});

document.getElementById('clearLog').addEventListener('click', () => {
  // Tomt log: taellingen til kortene begynder forfra, saa de ogsaa genvurderes her.
  chrome.storage.local.set({ actionLog: [] }, () => { renderLog(); renderStoetter(); });
});

document.getElementById('dismissStar').addEventListener('click', () => {
  chrome.storage.local.set({ starHintDismissed: true }, () => {
    if (chrome.runtime.lastError) return;
    document.getElementById('starHint').classList.remove('show');
  });
});

