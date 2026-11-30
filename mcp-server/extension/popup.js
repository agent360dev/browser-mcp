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

function refreshStatus() {
  chrome.storage.local.get({ mcpConnected: false, mcpCount: 0, sessions: {} }, (result) => {
    paintStatus(result.mcpConnected === true, result.mcpCount || 0,
                Object.entries(result.sessions || {}).filter(levende).length);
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
      return `<div class="log-entry"><span class="log-time">${time}</span><span class="log-method ${cls}">${esc(entry.method)}</span><span class="log-session">${esc(entry.session)}</span></div>`;
    }).join('');
  });
}

renderLog();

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
    refreshStatus();
    renderSessions();
  }, 3000);
});

document.getElementById('copyCmd').addEventListener('click', (e) => {
  navigator.clipboard.writeText(document.getElementById('setupCmd').textContent.trim());
  e.target.textContent = 'Copied!';
  setTimeout(() => { e.target.textContent = 'Copy command'; }, 1500);
});

document.getElementById('clearLog').addEventListener('click', () => {
  chrome.storage.local.set({ actionLog: [] }, renderLog);
});

