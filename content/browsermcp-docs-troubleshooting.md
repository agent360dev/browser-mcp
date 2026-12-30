// KILDE: egne dogfooding-fund - reliability-audit 2026-07-02 (FIX-1/2/4/5/13/17, staged til næste release), controlled-form-audit 2026-07-08 (R1-R4, rapport-fase), debugger-detach-quirk (kendt siden maj, memory + NOTES 2026-06-29), "extension not connected"-recovery = live-oplevet 2026-07-21 i denne chat. Gustav-godkendt at buggene offentliggøres (21/7). Versions-status: opdateret til v1.25.0 (24/7) - BEGGE halvdele af controlled-input-problemet nu fikset og live-verificeret på MUI (3/3 tests). Bonus-fund undervejs: opdigtede CDP key-codes (Key@ / Key.) var formentlig den største årsag, ikke per-tegn-skrivningen i sig selv.

# Troubleshooting: the real bugs

*Suggested URL: `/docs/troubleshooting` · Suggested title tag: "Browser MCP Troubleshooting: Real Bugs, Real Fixes (2026)" · Suggested meta description: "Extension stuck on 'not connected'? You are probably missing the MCP server half - plus the real bugs we found dogfooding Browser MCP: debugger detach, React forms appending text, stale-server reconnects." · Last verified: July 21, 2026*

---

**Short answer:** the five issues you are most likely to hit, with the fastest fix for each: **(0)** brand-new install that never connects → you are missing the MCP server half; register it with your agent (`claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` for Claude Code); **(1)** "Chrome extension not connected" on a setup that used to work → kill stale server processes, then reload the extension if calls still fail; **(2)** debugger detaches after 2-3 actions on one tab → continue in a fresh tab, or lean on `navigate`/`screenshot` which survive it; **(3)** text *appends* instead of replacing in React/Angular forms on macOS → **fixed in v1.29.1** - [update both the server and extension](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated); **(4)** `execute_script` blocked on strict-CSP sites → **fixed in 1.31.0**: scripts run only through the Chrome debugger, which the page's CSP does not stop; the dedicated tools (`fill`, `click`, `set_combobox`) are still the better first choice. Details, causes and fix status below - we found every one of these using the tool on our own work, and we would rather publish them than have you discover them.

## First: is it actually installed?

One exchange tells you more than any amount of config-reading:

```
You:     Open example.com and take a screenshot.

Claude:  [browser_navigate, then browser_screenshot]
         <image>
```

**An image back** - you are running; whatever you are chasing is a specific
problem below, not a broken install.

**A one-time code** (only when the two cannot pair by themselves) - paste it in the extension, press **Pair**, then say it
again. With an extension older than 1.35 the call may still work, with a warning, until Chrome has updated it. See [pairing](#pairing-needed-extension-too-old-to-pair-or-server-too-old-135) below.

**"I don't have browser access"** - the client never loaded the server. Restart the
client, then check the config file for your client on its install page.

**The call hangs, then times out** - the server is registered but the extension is
not answering. That is the "not connected" section below.

## The agent keeps pulling a tab in front of me

**Symptom:** you are working, and Chrome keeps bringing a tab and its window to the front while the
agent runs.

**Cause.** Chrome does not deliver mouse and keyboard events to a tab that is not the visible one in
its window. In a tab you are not looking at, the agent can navigate, read, screenshot, run scripts,
click, fill a field it finds by CSS selector and, from 1.38, choose in a combobox it finds the same
way. Key presses, hover, double-click, right-click, coordinate clicks and filling a field found by its *text* all fail. Since 1.29.2
those tools measure whether the page actually received the event instead of trusting Chrome's
acknowledgement, so you get an honest failure rather than a silent one. Up to 1.30.1 the agent then
called `browser_switch_tab`, which brought Chrome in front of you every time, and a screenshot of a
covered window raised Chrome and left it there.

**What changed in 1.30.2.** `browser_switch_tab` and `browser_screenshot` no longer bring Chrome in
front of you unless the agent asks for it with `bring_to_front: true`, which the tools tell it to use
only after asking you. (`browser_navigate` with `new_tab: true, eget_vindue: true, fokuser: true` can
also ask for focus for a window of its own; that too is only when the agent passes it.) `browser_switch_tab`
makes the agent's tab active in its window and says whether the page is hidden. If you work in the same
Chrome window as the agent, its tab can still become the visible one there; `browser_navigate` with
`new_tab: true` and `eget_vindue: true` gives the agent a window of its own (without a position it can
still open on your screen, behind or beside what you are doing). A screenshot of a covered window answers `window-covered`.

**What you can do today.** Reading and scripts work in a background tab, and so do screenshots, as long as Chrome produces a picture. When Chrome gives no picture in time, or the picture cannot be read back - usually because its window is covered by other windows or minimized - the answer is `window-covered`, and Chrome is not pulled in front; other errors are reported as they are.
Input - typing, hover, coordinate clicks - does not reach a tab that is not the visible one in its
window (measured). Whether it reaches the active tab of a window without the operating system's focus is
unmeasured in desktop Chrome, so the tools' `landed` answer decides. One observation on macOS (Chrome for Testing on GitHub's runner, 14 Oct 2026) saw a key press land in the active tab while another app (TextEdit)
was in front; that is one platform and one input type, not a general measurement. When input does not land, the agent
has to ask you, and you decide.

**Fix status: not fixed, and not fixable by us.** 1.30 did not deliver hands-off background input. Some of it cannot be solved at
all - CSS `:hover` is a state the renderer owns and no script can fake it, a script-dispatched event
is never `isTrusted`, and a real double-click's text selection is browser behaviour rather than an
event.

## Brand-new install: the extension says "not connected" and never turns green

**Symptom:** you installed the extension (usually from the Chrome Web Store), clicked the toolbar icon, and it sits on **"Not connected"**. Reconnect does nothing. No tool calls work, and your agent says it has no browser access.

**Cause: nothing is wrong - you have installed half the product.** Browser MCP is a Chrome extension **plus** a local MCP server, and the extension's only job is to connect to that server. The Chrome Web Store cannot ship the server (it is an npm package your agent runs), and npm cannot ship the extension (Chrome forbids self-installing extensions). So each half is installed separately, and installing only the extension leaves it with nothing to connect to.

**Fix - register the missing half with your agent.** Claude Code:

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

Codex:

```bash
codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest
```

Cursor, Windsurf or most other clients - add this to that client's MCP config (VS Code uses the root key `servers` instead of `mcpServers`):

```json
{"mcpServers": {"browser-mcp": {"command": "npx", "args": ["@agent360/browser-mcp@latest"]}}}
```

Then **restart your agent** so it launches the server, and click the extension icon again. Per-client walkthroughs: [Claude Code](/docs/install-claude-code) · [Cursor](/docs/install-cursor) · [VS Code](/docs/install-vscode) · [Codex](/docs/install-codex).

**Note on `npx @agent360/browser-mcp install`:** that command copies the extension files to `~/.browser-mcp/extension/`, which is useful for an unpacked install, and registers the server with Claude Code, Codex, VS Code and Cursor if it finds them, and from 1.38 also with the ChatGPT desktop app (without `codex` on the PATH, only when the folder `$CODEX_HOME` or `~/.codex` exists) and Claude Desktop. Any other client: add the block above to its config.

**How to tell this apart from a real fault:** if you have never run an `npx @agent360/browser-mcp …` command on this machine, this is your problem - not the sections below. A quick check that a server is running at all:

```bash
lsof -iTCP:9876-9895 -sTCP:LISTEN    # macOS/Linux - expect one line per session using the browser right now
```

Nothing listed means no server, which means nothing for the extension to find. (The server is not a daemon: it starts when your agent starts and exits when it disconnects, so an empty list while no agent is running is also normal.)

## Windows: "spawn npx ENOENT" - the client cannot find Node.js

**Symptom:** your AI client lists `browser-mcp` as failed, and its log says `spawn npx ENOENT`. The extension sits on "Not connected", because no server ever started. (`ENOENT` is the system's "no such file": the client tried to run `npx` and found no program of that name.)

**Cause: Node.js is not installed, or its folder is not on your `PATH`.** `npx` comes with Node.js, and the server needs Node.js 20 or newer. A client that was already running when you installed Node.js still has the old `PATH`.

**Fix:**

1. Open a new terminal and run `node -v` and `npx -v`. Both must print a version, and `node -v` must say v20 or higher.
2. If either says it is not recognised, install Node.js 20 or newer from [nodejs.org](https://nodejs.org/); the installer puts it on your `PATH`.
3. Quit your AI client completely and start it again, so it picks up the new `PATH`. Then ask your agent to use the browser once more.

Still `spawn npx ENOENT` although `node -v` works in a terminal? Then the client was started with an older `PATH` than your terminal has. Sign out of Windows and back in (or restart the computer), then start the client again.

## Upload fails with "Not allowed"

**Symptom:** `browser_upload_file` or `browser_drop_file` fails, and the error says "Not allowed".

**Cause:** Chrome only hands a file to the page when "Allow access to file URLs" is on for the Agent360 Browser MCP extension (chrome://extensions, Agent360 Browser MCP, Details). It is off by default for Chrome Web Store installs, and both tools hand files over the same way.

**What you can do:** attach the file yourself. The switch also lets the extension open any local file as a page, so turning it on is your call. From 1.30.2 a "Not allowed" error from the handoff is reported as `file-access-off` unless Chrome confirms that file access is on, and the answer says the same.

## "The working directory is the file system root" (1.38)

**Symptom:** an upload, a download, a PDF, a recording or a screenshot with a `path` is refused with that sentence, and nothing was sent to Chrome.

**Cause:** files are used only inside the folder your AI client starts the server in. Some desktop apps start it in `/`; Claude Desktop on macOS does. A root limits nothing, so file tools are refused there.

**Fix:** give the server a folder of its own, then restart the client. For Claude Desktop, use [this entry](/docs/install-claude-desktop/#saving-and-uploading-files-on-a-mac). For Codex and the ChatGPT desktop app, add `cwd = "/path/to/your/folder"` under `[mcp_servers.browser-mcp]` in `~/.codex/config.toml`.

## "Chrome extension not connected after 5 retries"

**Symptom:** every tool call fails with this error even though Chrome is open and the extension is installed.

From 1.38, an extension that did connect and was refused answers `extension-refused` instead of this error (see [pairing](#pairing-needed-extension-too-old-to-pair-or-server-too-old-135) below), so this section is for a server that saw no extension at all.

**Cause:** a stale MCP server process (or its socket) from a previous session - common after a reboot or when several agent sessions have started servers. The extension keeps trying to reach a bridge that is no longer the live one, and after long outages its reconnect loop can give up entirely.

**Fix:**
1. `pkill -f browser-mcp` (kills stale servers; your MCP client restarts a fresh one on the next call)
2. If calls still fail: open `chrome://extensions` and hit the reload icon on Browser MCP - this restarts the extension's service worker and its reconnect loop
3. Chrome Web Store says installed, but chrome://extensions does not list it: on the store page choose Remove from Chrome, then Add to Chrome, and wait 20 seconds.
4. Retry the tool call

**If Chrome itself is closed (1.38, a setting that is off by default).** On macOS, set `BROWSER_MCP_START_CHROME=1` in the Browser MCP entry of your client's MCP config, and `BROWSER_MCP_CHROME_PROFILE_DIR` to Chrome's folder name for the profile that has the extension (`Default`, `Profile 1`; it is the last part of "Profile Path" on `chrome://version`, not the name in the extension popup). When a call then finds no extension and Chrome is not running, the server starts Chrome with `open -g -a "Google Chrome"`, once, and waits a few seconds for the extension; if it has not connected by then, call again. It never starts anything while Chrome's own process is running, also when only another profile's windows are open: that case stays `profile-not-connected` or the error above. A headless Chrome that another program started does not count as running. It does not start Chrome while `BROWSER_MCP_PROFILE` is set. At most one start a minute for each server process. It is not measured whether Chrome stays behind the windows you are working in when it starts. On Windows and Linux nothing starts.

## `profile-not-connected`, `profile-ambiguous` or `profile-disconnected` (1.31)

**Symptom:** a tool call answers one of these, with `sent: false`.

**Cause:** the client has `BROWSER_MCP_PROFILE` set, the chat was already driving one Chrome profile, or (from 1.35) several named profiles are connected and none is set. Nothing was sent to Chrome:

- `profile-not-connected`: no connected profile has that name. Check that Chrome is open in that profile and that the name in the extension popup ("This Chrome profile") is exactly the same. `connected` in the answer lists what the server can see.
- `profile-routing-unsupported`: every connected extension is older than 1.31 and reports no name. [Update the extension](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated), or remove `BROWSER_MCP_PROFILE`. Store approval, Chrome download and activation are separate steps; reloading cannot fetch an unapproved version.
- `profile-ambiguous`: two profiles carry the same name - give each its own name - or one profile is connected twice (a copied Chrome profile). A copy keeps the same installation id, so renaming it does not help: close the copy, or reinstall the extension in it. When a copy and another profile both carry the name, the answer gives both pieces of advice: close or reinstall the copy, and give the profiles their own names. The answer's note says which case it is, and `browser_provide_feedback` says the same.
- `profile-disconnected`: the profile the chat was driving closed, or its extension reloaded. The server does not move to another profile on its own. Call again: that call picks a profile anew (or answers `profile-not-chosen` when more than one connected profile has a name). In a partition that follows the chat's profile, it looks for that same profile again and does not pick another one.
- `profile-invalid`: `BROWSER_MCP_PROFILE` is not a valid name (letters, digits, dot, dash and underscore, up to 32). Fix it and restart the client.
- `profile-not-chosen` (1.35): `BROWSER_MCP_PROFILE` is not set, and more than one connected profile has a name, so the server does not pick one for the chat. `profiles` lists the names. Set `BROWSER_MCP_PROFILE` to the one this client should drive and restart the client; without a restart, `browser_partition` with action `new` and that `profile` gives the agent a partition in it. With one profile, or none named, nothing changes. With exactly one named and others unnamed, the server still picks as before (the newest extension version, then the one that connected last), and that can be an unnamed one: name every profile to be asked instead.

`browser_about` lists the connected installations.

## `pairing-needed`, `extension-too-old-to-pair` or `server-too-old` (1.35)

**Symptom:** a browser call answers one of these (or, from 1.38, `extension-refused`), and nothing is run in Chrome.

- `pairing-needed`: from 1.35.1 the extension and the server pair by themselves on the same computer. You see this when they cannot: WSL, a container, a browser in a folder the server does not know, an extension other than the store one or the copy in `~/.browser-mcp/extension`, one half still at 1.35.0, or a server you removed with **Remove** in the popup (only a code pairs it again). If the answer has `retries_by_itself_in_seconds`, the extension is about to try again by itself: wait that long and call again first. If the answer is the same then, or it names no wait, use the one-time `code` in it: open the Browser MCP extension (its icon in the Chrome toolbar), paste it, press **Pair**, then call again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). The code works once and for 10 minutes, and asking again before then gives the same code. If the popup says the code has expired or is used up, ask your agent for a new one.
- `extension-too-old-to-pair`: the extension is older than the server and cannot pair, and either this computer has already completed a pairing or a newer extension (likely in another Chrome profile) is waiting to pair on the same port, so the server sends it no commands. [Update the extension](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated): for a store install, store approval, Chrome download and activation are separate steps; for an unpacked copy, update its files and reload it at `chrome://extensions`.
- `server-too-old`: the extension is 1.35 or newer and the server is older. Restart your AI client to start the newest server. If the message stays, either the new server is not on npm yet, or your client starts a locked copy: see the list below.
- `pairing-store-unusable`: the server cannot keep or read its keys in `~/.browser-mcp/pairing`. It must be a plain folder owned by you; fix it, then call again.
- `extension-refused` (1.38): an extension connected to the server and the server closed its connection, and it was not connected when the call came (the answer is given for a minute after the refusal; `reason` and `close_code` are what the server closed it with, for example that the extension could not prove its key). Before 1.38 this looked like "Chrome extension not connected after 5 retries". Reload the extension at `chrome://extensions` in that Chrome profile: an unpacked copy can show the new version in its popup while its service worker still runs the old code until it is reloaded. With `reason` "not the pinned extension", `BROWSER_MCP_EXTENSION_ID` ties the server to another extension: fix or remove it and restart the client.

If `server-too-old` stays after a restart, update the copy your client starts, where you installed it:

- `.mcpb` file (Claude Desktop): download the new `.mcpb` from the [latest release](https://github.com/agent360dev/browser-mcp/releases/latest) and open it.
- Global npm install: run `npm i -g @agent360/browser-mcp@latest`.
- Registry, gallery or an MCP config that pins a version (such as `@1.34.0`): change it to `@agent360/browser-mcp@latest`.

## The debugger detaches after 2-3 actions on one tab

**Symptom:** a sequence of clicks/fills on the same tab works, then actions silently stop landing; `browser_navigate` and `browser_screenshot` keep working.

**Cause:** a Chrome Debugger API attach/detach lifecycle issue in the extension - the attach state can drop after a few debugger-driven actions on one tab. This is our oldest known quirk and the top item on the reliability roadmap.

**Workarounds today:** batch actions per tab and continue in a new tab when actions stop landing; `navigate`/`screenshot`/`get_page_content` are unaffected. **Fix status:** a reliability batch (self-recovering attach state, ghost-attach retry, several session-stability fixes) **shipped in v1.24.0**. It reduces the failure rate but we are not claiming the underlying attach/detach lifecycle is solved - if you still hit it on v1.24.0, please open an issue with the tab and action sequence.

## React/Angular forms: filled text appends instead of replacing (macOS)

**Symptom:** on framework-controlled inputs, `browser_fill` on a non-empty field produces old-text + new-text.

**Cause (we published the audit internally on 2026-07-08 and the diagnosis is embarrassingly specific):** the field-clear step sent select-all as **Ctrl+A - but on macOS select-all is Cmd+A**, so nothing got selected and the new text landed after the old. A second, related gap: `fill` types per-character instead of using the `Input.insertText` primitive that our own `set_date` and `set_combobox` tools already use, which strict frameworks handle better.

**Fix status: shipped in v1.29.1.** The Cmd+A clear shipped in **v1.24.0** and the typing rewrite in **v1.25.0**, and we said both halves were fixed. They were not: on 2026-09-08 the append came back on a React form, because the keystroke clear does not empty a controlled field. The fix (read the field back, clear it through the native setter if it is still full) shipped in v1.29.1. (An earlier release note claimed the typing rewrite had already shipped when it had not; we corrected the record rather than let it stand, and then actually shipped it.)

**What v1.25.0 changed, and the part we did not expect.** The plan was simply to send `Input.insertText` instead of typing character by character. While doing it we found a second, unrelated defect that was probably the larger cause: the per-character path built the CDP `code` field as `"Key" + character`, which is only correct for letters. `"1"` became `Key1`, `"@"` became `Key@`, a space became `Key `. Frameworks that branch on `event.code` - masked inputs, shortcut handlers, several React form libraries - see an unknown code and drop the keystroke. Typing `user@example.com` was sending two invalid codes, on precisely the characters that make it an email address.

So v1.25.0 does both: `fill` now sends one `Input.insertText`, verifies the field is non-empty, and only falls back to character-by-character typing if nothing landed - and that fallback now emits real US-layout key codes (`@` reports `Digit2`, the physical key it sits on). Characters with no sensible mapping (accented, CJK, emoji) omit the field rather than invent one. This also closes a silent failure: a swallowed insert used to return success with an empty field.

**Verified on MUI (React-controlled inputs):** an email with `@` and `.` lands exactly and floats the Material label - which only happens when React's own state registers the input, not merely the DOM value; a pre-filled field is replaced cleanly with no leftover text; and a 55-character value now produces **one** `input` event instead of 55.

## I left a chat running overnight and the browser tools were gone

**Symptom:** the chat is still open the next morning, but every browser call fails, and typing `/mcp` (or restarting the client) brings the tools back. One user found this behind roughly 85% of their disconnects (#99).

**Cause:** the server exits on its own after 4 hours without a browser call. That exit is a backstop, not the real watchdog: the server also leaves when its stdin closes or a process in its parent chain exits, which is how it notices that the chat that owns it is gone. Only a browser call resets the 4 hours, so a chat that spends the night on builds or tests counts as idle.

**Status: a setting in 1.35.** `BROWSER_MCP_IDLE_TIMEOUT_HOURS=24` in the server's environment gives it 24 hours; `0` turns the idle exit off, and the server then leaves only when the chat that owns it does. A value under 2 hours, or one that is not a number, is refused with a line on stderr, and the default 4 is used. The port is still released when the last tab closes. The exit stays on by default because on Windows there is no process list to walk: there, besides stdin, only the nearest parent and this limit are left. On 1.34 and earlier, any browser call resets the clock: an agent busy with other work can call `browser_about` more often than every 4 hours.

## `execute_script` fails on strict-CSP sites

**Symptom:** raw script execution returns errors (or nothing) on hardened sites - Google properties, Stripe-class dashboards.

**Cause (up to 1.30.3):** the first two attempts went through script injection, where the isolated-world path is constrained by the extension's own CSP and the main-world path by the site's, before the debugger was tried.

**Status: fixed in 1.31.0.** `browser_execute_script` and `browser_select_frame` run your agent's JavaScript only through the Chrome debugger (`Runtime.evaluate`), in the page's or frame's own context, and a page's CSP does not stop that. What is left: when Chrome refuses the debugger (an enterprise policy, or the debugging notice was cancelled), the call fails with an error that says the code was not run. The purpose-built tools - `fill`, `click`, `set_date`, `set_combobox`, `get_page_content` - are still the better first choice, because they check what happened on the page.

## My tabs close every time the chat finishes a reply

**Symptom:** the agent works, you get your answer, and a second later its tabs disappear. Next reply it opens
new ones and starts over, so nothing you were logged into or scrolled to survives from one reply to the next.
Reported with LM Studio (#95).

**Cause.** Some clients stop the MCP server when a reply is finished and start it again for the next one. The
extension cannot tell that apart from "the chat is gone": an unexpectedly dropped connection is exactly the case
where its tabs must be closed, or every abandoned chat would leave tabs behind in a coloured group with no owner.
So every reply ended a session, and the session's tabs went with it.

**Status: a switch in 1.35, and from 1.38 it takes a name.** Set `BROWSER_MCP_KEEP_TABS=1` in the Browser MCP entry of your client's MCP config.
The tabs then stay open when the connection ends and the session is kept, so the next reply picks the same tabs
back up instead of opening new ones, also when the client starts the server through `npx` (on macOS and Linux; with `1` on
Windows through `npx` the client cannot be found, so the switch is off for that server and it says so). To use it through `npx` on Windows, or to give a client's tabs a name of their own,
from 1.38 you can set `BROWSER_MCP_KEEP_TABS` to a name of your choice instead of `1`, for example `lmstudio` (a letter first, then letters, digits, dot, dash or underscore, up to 64 characters; capital letters do not matter).
The tabs are then tied to the name instead of to the client, so the next server started with the same name picks them up, on every system and also through `npx` on Windows.
A client with another name does not take them, and two clients with the same name share them.
If another program starts in between and gets the same
port, it gets tabs of its own; yours wait for your client or your name. Chats inside the same client share the kept tabs. It is off by default, because a
chat that is really over should not leave tabs behind. One thing to know: with `1`, if you close or restart the client, the tabs stay open and are not picked up again -
closing them yourself ends the session. With a name, the next server started with that name picks them up.

## Why publish our own bug list?

Because we use Browser MCP all day on real work, the failure modes above are facts of the product today, and a docs page that pretends otherwise costs more trust than it buys. This page changes when the fixes ship - every claim on it is dated.

## FAQ

**I installed it from the Chrome Web Store. Why do I still have to run a terminal command?**
Because the store can only give you the extension, and the extension is a bridge - it needs the local MCP server on the other end. That server is the npm package your agent runs, and Google has no way to register it for you. One command, once: `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` (or the equivalent for your client).

**Does the debugger banner ("Agent360 Browser MCP" started debugging this browser) mean something is wrong?**
No - that is Chrome's standard notice whenever the Debugger API is attached. It disappears when the session ends.

**Do these bugs affect what data leaves my machine?**
No. None of the issues above send anything anywhere. The server and the extension bridge run locally, and what your agent reads goes to your AI client (and, if that client uses a cloud model, on to its model provider), as always.

**Where do I report something not listed here?**
[Open a bug report](https://github.com/agent360dev/browser-mcp/issues/new?template=bug.yml) - the template takes two minutes, and dogfooding plus user reports is exactly how the list above got built.
