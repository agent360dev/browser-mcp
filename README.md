# [Browser MCP](https://browsermcp.dev)

Your agent in the Chrome you're already signed into. It can stop and ask you for a 2FA code. MIT, runs on your machine, no account.

[![Four agents, each in its own tab group. One reaches a 2FA code, asks you, and carries on](https://raw.githubusercontent.com/agent360dev/browser-mcp/main/assets/demo.gif)](https://browsermcp.dev)

[![npm downloads](https://img.shields.io/npm/dw/@agent360/browser-mcp)](https://www.npmjs.com/package/@agent360/browser-mcp)
[![GitHub stars](https://img.shields.io/github/stars/agent360dev/browser-mcp)](https://github.com/agent360dev/browser-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-live-green)](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)
[![Glama](https://glama.ai/mcp/servers/agent360dev/browser-mcp/badges/score.svg)](https://glama.ai/mcp/servers/agent360dev/browser-mcp)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.agent360dev%2Fbrowser--mcp-blue)](https://registry.modelcontextprotocol.io/v0.1/servers/io.github.agent360dev%2Fbrowser-mcp/versions/latest)
[![PulseMCP](https://img.shields.io/badge/PulseMCP-Agent360_Browser-blue)](https://www.pulsemcp.com/servers/agent360dk-browser)
[![mcp.so](https://img.shields.io/badge/mcp.so-Agent360_Browser-blue)](https://mcp.so/servers/browser-mcp-agent360dk)
[![mcpservers.org](https://img.shields.io/badge/mcpservers.org-Browser_MCP-blue)](https://mcpservers.org/servers/agent360dk/browser-mcp)

## Install

1. Add the [Chrome extension](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl). Updates follow [store approval, Chrome download and idle activation](#keeping-it-updated).
2. Register the server. The extension does nothing on its own:

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

Restart Claude Code, then say: "Open example.com and take a screenshot." An image back means both halves are talking.

The first time with extension 1.35 or newer, your agent gives you a one-time code instead and the icon shows **PAIR**: click the icon, paste the code within 10 minutes, press **Pair**, then say it again. You do this once per Chrome profile. With an older extension from the store, the calls still work and each answer carries a warning; the code comes the first time after Chrome has updated the extension to 1.35.

<details>
<summary>Cursor, VS Code, Codex, and other clients</summary>

Same server, that client's own config.

[![Add to Cursor](https://img.shields.io/badge/Add%20to-Cursor-000?logo=cursor)](https://cursor.com/install-mcp?name=browser-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBhZ2VudDM2MC9icm93c2VyLW1jcEBsYXRlc3QiXX0%3D)
[![Add to VS Code](https://img.shields.io/badge/Add%20to-VS%20Code-0098FF?logo=visualstudiocode)](https://vscode.dev/redirect/mcp/install?name=browser-mcp&config=%7B%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40agent360%2Fbrowser-mcp%40latest%22%5D%7D)

Or paste this to your assistant (Claude Code, Cursor, Codex, VS Code, Windsurf, Cline) and it sets itself up:

> Set up Browser MCP for me. Read https://browsermcp.dev/llms-install.md and follow it for whichever AI client you are running in. Some steps only I can do - tell me which, and wait for me. When I confirm, call `browser_list_tabs` to prove both halves are talking.
>
> If you cannot open URLs: `npx @agent360/browser-mcp install`

Guides: [Cursor](https://browsermcp.dev/docs/install-cursor/), [VS Code](https://browsermcp.dev/docs/install-vscode/), [Codex](https://browsermcp.dev/docs/install-codex/), [the rest](https://browsermcp.dev/docs/install-claude-code/). Unpacked install and the zip: [the long version](https://github.com/agent360dev/browser-mcp/blob/main/docs/the-long-version.md).

Inside Claude Code, install the server as a plugin instead of `claude mcp add`. The Chrome extension is still required.

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

The plugin starts the server with `npx @agent360/browser-mcp@latest`.

</details>

## How it compares

Playwright MCP wins when the job has to be reproducible in CI. This one is for the Chrome you are already signed into, including the step where it stops and asks you.

| | Browser MCP | Playwright MCP | BrowserMCP.io (`BrowserMCP/mcp`) | mcp-chrome (`hangwin/mcp-chrome`) |
|---|---|---|---|---|
| Real signed-in Chrome | Only mode | Opt-in `--extension`. Default is a browser it launches | Yes. Your Chrome | Yes. Your daily Chrome |
| Asks you for a 2FA code or a CAPTCHA | `browser_ask_user` | No such tool in the 72 documented tools counted 2026-11-22. `browser_annotate` waits for markup and asks nothing | Not in their README. Pairing is a click at setup (README, 2026-12-08) | Not in the README tool list (2026-12-08) |
| Several agents, tab groups | Up to 20, each in its own colour-coded tab group | With `--extension`, each client gets a coloured tab group (`--session-color`, README 2026-12-08) | Each AI app gets tabs of its own; the extension covers tab groups (README, 2026-12-08) | Not in their README |
| Open-source extension | Yes. MIT, source in this repo | Yes. Their README links to the public extension in the Playwright repo | Yes. Apache-2.0, `apps/extension` in the repo | Yes. MIT |
| Telemetry to the maker | None in the extension or server ([privacy](https://browsermcp.dev/privacy.html)). Tool results still go to your AI client | Not stated in their README | Not stated in their README. They write that everything runs on your computer | README says fully local. Telemetry is not named |
| CI-reproducible | No. It is your Chrome | Yes. `--headless` and isolated profiles are the designed-for mode | The product drives your Chrome. `pnpm smoke` is a development check in headless Chromium | Not documented. It uses your daily Chrome |

Playwright's ask-you row is the count on [Playwright MCP vs Browser MCP](https://browsermcp.dev/compare/playwright-mcp/) (72 documented tools, counted 2026-11-22), plus their README re-read on 2026-12-08 for `--extension`, tab groups and headless. BrowserMCP.io and mcp-chrome cells dated 2026-12-08 were read from those READMEs that day. This table has no download or star counts. Longer write-ups: [browsermcp.io alternative](https://browsermcp.dev/compare/browsermcp-io/), [vs mcp-chrome](https://browsermcp.dev/compare/mcp-chrome/).

> Not browsermcp.io. This is Agent360 Browser MCP (`@agent360/browser-mcp`).

If this saved you a login, a [star](https://github.com/agent360dev/browser-mcp) helps others find it.

The extension alone sits on "Not connected" until the server is registered. What it can and cannot get past: [capability matrix](https://browsermcp.dev/docs/capability-matrix/). The film, 1 min 53 s with sound: [browsermcp.dev/#full-film](https://browsermcp.dev/#full-film). The sister project for the rest of a Mac is [Computer MCP](https://github.com/agent360dev/computerMCP).


## You're in. Now what?

Nothing happens until you ask, and the hardest part of a new tool is knowing what to ask for. Paste one of these to your agent (where it says example.com, put your own site):

| Say this | What it shows |
|---|---|
| *"Open example.com and take a screenshot."* | **Start here.** An image back instead of *"I don't have browser access"* means both halves are talking. That is the whole install test. The first time with extension 1.35 or newer you get a one-time code to paste in the extension instead; then say it again. |
| *"Open Gmail and tell me who sent my last 3 emails."* | The one that shows the difference - it works because it is *your* browser, already signed in. A fresh headless browser would hit a login wall here. |
| *"Go to my analytics dashboard, pull this month's numbers, and put them in a table."* | A dashboard you are signed into in this Chrome. No API key, no export, no integration to build first. |
| *"Fill in the signup form at example.com/signup with my details. Stop and ask me before anything sensitive."* | You stay in the loop - the agent can pause and ask you before passwords, payment details, or anything it should not decide alone. |
| *"Log me in at app.example.com. If it emails a code, open Gmail, read the code and continue."* | The move that needs no email-API setup: it opens your Gmail, reads the one-time code and finishes the sign-in. |
| *"Walk through my app's signup flow as a real user and tell me where it breaks."* | End-to-end QA of your own product, in the same browser your users have. |

**Want everything to stop?** From 1.35 the extension popup has one button, **Stop all agents**. While it is set, every agent's browser call in this Chrome profile answers `paused-by-user` and nothing is sent to the browser - until you click **Resume agents**. A step that was already running may still finish; a long list read stops at its next round, and an armed dialog answer, a running network capture and a waiting question to you are ended.

**Want to see what the agent touches?** From 1.36 the extension popup has a switch, **Show what the agent touches**. Turn it on, and Chrome highlights the element in the session's group colour just before the agent clicks it, hovers over it, types into it, picks from it or drops a file on it (`browser_click_xy` highlights the element under the point). Chrome draws the highlight itself, so nothing is added to the page, and it sits on the element on Retina screens and in the phone view too. It is removed when the step ends: normally before the agent gets its answer, and if the step opened a dialog, when the dialog is answered. The pause you choose (none, 0.3 s or 1 s) adds up to 1 s for each element it highlights, and is skipped on a background tab, in a minimised window and for a field below the visible part of the page. Nothing is highlighted when Chrome cannot point at the element (a hidden file field, for example); `browser_set_combobox` highlights the field, not the option, `browser_set_date` does not highlight the calendar clicks, and `browser_drop_file` without a selector highlights the whole page. It is off until you turn it on.

The pattern: **many of the browser tasks you would do yourself, on sites you are already signed into.** It is strongest where there is no API - internal dashboards, admin panels, portals, LinkedIn. Built something good? [Add it to the gallery](USE_CASES.md).

## Why This Over Playwright MCP / BrowserMCP?

| | Browser MCP | Playwright MCP | BrowserMCP.io |
|---|---|---|---|
| **Browser** | Your real Chrome, via extension | Persistent profile by default, or your Chrome via their extension | Your real Chrome |
| **Maintained** | Actively - latest release v1.35.0 (2026-12-10) | Actively (Microsoft) | Actively - latest npm `2.5.0` (2026-11-12), after no public commits from 2025-04-24 to 2026-10-27 |
| **Logins/cookies** | Your existing session | Persistent profile keeps logins between runs | Already authenticated |
| **Several agents, one logged-in profile** | 20 concurrent, each with its own color-coded tab group | Also supported: their extension gives each connected client its own coloured tab group | Supported: each AI app gets tabs of its own; no limit documented |
| **Human-in-the-loop** | `browser_ask_user` - 2FA, CAPTCHA, credential input | 72 documented tools (counted 2026-11-22), with no tool that asks you a question mid-task and takes your answer; `browser_annotate` (opt-in, `--caps=devtools`) waits for you to mark up the page, but asks nothing (checked 2026-11-22) | A pairing click at setup; no mid-task prompt documented |
| **Token-finding guides** | 9 built-in (Stripe, HubSpot, Slack...) | None | Not documented |
| **CORS bypass** | `browser_fetch` from extension background | N/A | Not documented |
| **Network monitoring** | `browser_network` lists a tab's last 500 requests, redacted; `browser_wait_for_network` waits for one | Built-in | `requests` lists a tab's last 500 requests |
| **CSP-strict sites** | Chrome Debugger API throughout | Works | Chrome Debugger API, via Playwright over CDP |
| **Custom dropdowns** | Angular Material, React Select support | Works | Not measured |
| **Install** | `claude mcp add` + extension from the Chrome Web Store | `npx @playwright/mcp` | `npx @browsermcp/mcp` + Chrome Web Store |

### The pages that defeat everything else

The reason this works where headless dies is not that it slips past anything. It is that
there is nothing to slip past: it is your Chrome, your session, your consent. What is left
is the hard part - pages that fight *any* automation because of how they are built.

Every release is gated on a flow test against a real Chrome that has to survive exactly
those: all 47 tools are exercised, and the gate also checks that the extension Chrome is
running is the one being released - not another copy with the same version number. The
failures that do show up are honest ones: mouse events are not delivered to a tab that is
not in front, and the tools say so instead of reporting success. What the test covers

- **strict CSP** - navigate, read, execute, wait and click all still work (scripts run
  through the Chrome Debugger API, and the rest falls back to it when script injection is blocked)
- **cross-origin iframes** - seen into and reached inside
- **shadow DOM** - selectors reach through it
- **controlled inputs** - `fill` sticks in a React-style controlled field
- **honesty checks** - `click` refuses a 0×0 element instead of hitting (0,0), and says so
  when the page never took the event

### Known limitation: working in a tab you are not looking at

In a tab you are not looking at, the agent can navigate, read, screenshot, run scripts, click,
and fill a field it finds by CSS selector. Chrome does not deliver mouse and keyboard events to a
tab that is not the visible one in its window, so key presses, hover, double-click, right-click,
coordinate clicks, combobox typing, and filling a field found by its *text* all fail with an error
that says so. The agent can then call `browser_switch_tab`, which makes that tab the active one in
its window, but since 1.30.2 it does not bring Chrome in front of you. Input that needs Chrome in
front can then still fail, and the
agent asks you first: only with `bring_to_front: true` does Chrome come forward. A screenshot of a
window covered by other windows likewise answers `window-covered` instead of raising Chrome.

Those tools measure whether the page actually received the event rather than trusting Chrome's
acknowledgement, so a background tab produces an honest failure instead of a silent one.
(Introduced in 1.29.2 - see CHANGELOG.md for which release you are on.)

Fully hands-off background input is not part of 1.30, and it is not something we can fix: Chrome
delivers no mouse or keyboard input to a tab that is not the visible one in its window (measured).
Whether it does to the active tab of a window without the operating system's focus is unmeasured in
desktop Chrome, so the tools' `landed` answer decides. One observation on macOS (Chrome for Testing on GitHub's runner, 14 Oct 2026) saw a key press land in the active tab while another app (TextEdit)
was in front; that is one platform and one input type, not a general measurement. Some of it cannot be solved at all: CSS
`:hover` is a state the renderer owns and no script can fake it, a script-dispatched event is
never `isTrusted`, `elementFromPoint` stops at a cross-origin iframe, and the text selection a
real double-click makes is browser behaviour rather than an event.


That last group matters most. A tool that quietly reports success is worse than one that
fails, because you build on the answer. Where we still fall short of it, it is written
down: see [#19](https://github.com/agent360dev/browser-mcp/issues/19).

> **Corrected 2026-09-07, and again 2026-09-19.** This table used to say Playwright MCP was
> headless and made you log in every time. That was wrong. The row we then called "the one that
> survives" - concurrent clients conflicting on one profile - was wrong too: that limitation
> belongs to their persistent-profile mode, and their Chrome extension explicitly gives each
> connected client its own coloured tab group, which is the same mechanism we describe on our own
> row. We had corrected one page and not the pattern. The row that actually survives is
> human-in-the-loop, and it is the one we measured: the Playwright MCP README lists 72 documented tools (counted 2026-11-22)
> and no tool that asks you a question mid-task and takes your answer; `browser_annotate` (opt-in, `--caps=devtools`) waits for you to mark up the page, but asks nothing (checked 2026-11-22).

> **On the name:** the similarly-named `browsermcp.io` (`@browsermcp/mcp`) is a different, unaffiliated project - larger than this one (100,000 Chrome Web Store users to our 2,000, measured 13 November 2026) and, after eighteen months without a commit in its public GitHub repo (24 April 2025 to 27 October 2026), shipping again: six npm versions, `2.0.0` on 26 October to `2.5.0` on 12 November 2026. Their `2.0.0` replaced the thirteen named tools with a single `browser` tool that takes command lines, so a config written for `0.1.3` no longer matches. This is Agent360 Browser MCP (`@agent360/browser-mcp`). The BrowserMCP.io column in the table above was read from their published `2.5.0` package; all figures measured 13 November 2026. [Full side-by-side →](https://browsermcp.dev/compare/browsermcp-io/)

### Environment variables

All nine are optional. None is needed for normal use.

| Variable | Effect |
|---|---|
| `BROWSER_MCP_CHECK_NPM=1` | Makes `browser_provide_feedback` also compare this server against the latest version published on npm. Off by default, so the call stays fast and works offline. |
| `BROWSER_MCP_EXTENSION_ID=<32-char id>` | Pins the server to one specific Chrome extension. Use it when more than one copy of Browser MCP is loaded and you want a given session to always talk to the same one. It cannot tell Chrome profiles apart: the Chrome Web Store extension has the same id in every profile. `BROWSER_MCP_PROFILE` does that. |
| `BROWSER_MCP_PROFILE=<name>` | From 1.31: drive the Chrome profile whose extension popup carries this name ("This Chrome profile"). Letters, digits, dot, dash and underscore, up to 32. Works together with `BROWSER_MCP_EXTENSION_ID` (both must match). An invalid value is not ignored: every browser call answers `profile-invalid`. From 1.35, without it and with more than one named profile connected, browser calls answer `profile-not-chosen` instead of the server picking one. See [Several Chrome profiles](#several-chrome-profiles). |
| `BROWSER_MCP_IDLE_TIMEOUT_HOURS=<hours>` | From 1.35: how many hours the server may go without a browser call before it exits on its own. Unset, it is 4. A longer limit (`24`) suits a chat you leave running overnight; `0` turns the idle exit off, and the server then leaves only when the chat that owns it does (its stdin closes, or its parent process exits; on Windows only the nearest parent is watched). A value under 2, or one that is not a number, is refused with a line on stderr, and 4 is used. The port is released when the last tab closes either way. |
| `BROWSER_MCP_KEEP_TABS=1` | From 1.35: keep a session's tabs open when the connection ends, instead of closing them. Off by default. Use it with a client that stops the MCP server between replies - LM Studio does - where every reply would otherwise end a session and close its tabs; with the switch on, the next reply starts the server again and it picks the same tabs back up. Accepts `1`, `true` or `yes` (and `0`, `false`, `no`); anything else is refused with a line on stderr and the tabs are closed as usual. If the client is closed or restarted, the tabs stay open and are not picked up again - closing them yourself ends the session. Chats inside the same client share the kept tabs, and on Windows through `npx` the client cannot be found, so the switch is off for that server (it says so on stderr). |
| `BROWSER_MCP_START_CHROME=1` | From 1.36: when a browser call finds no extension and Chrome is not running, start Chrome once (macOS only; the server runs `open -g -a "Google Chrome"`), then wait for the extension the way the call already does. Off by default; any value but `1` is off. Nothing starts while Chrome's own process is running, also when only another profile's windows are open, so `profile-not-connected` and the other answers do not change; a headless Chrome that another program started does not count as running. It does not start Chrome while `BROWSER_MCP_PROFILE` is set. At most one start a minute for each server process. If the extension has not connected after a few seconds, the call fails as before: call again. Not measured: whether Chrome stays behind the windows you are working in when it starts. On Windows and Linux nothing starts. |
| `BROWSER_MCP_CHROME_PROFILE_DIR=<folder>` | From 1.36, used with `BROWSER_MCP_START_CHROME=1`: Chrome's own folder name for the profile to open, for example `Default` or `Profile 1` (the last part of "Profile Path" on `chrome://version` in that profile) - not the name in the extension popup. Letters, digits, space, dot, dash and underscore, up to 64 characters. A value that does not fit is not used: Chrome is not started, and the server says so on stderr. Unset, Chrome opens the profile it used last, which may not be the one with the extension. |
| `BROWSER_MCP_TOKEN` | **Ignored** - the server says so when it starts. It belonged to the pairing of 1.30.0, which kept nobody out and was withdrawn in 1.30.1. From 1.35 pairing needs no variable: with extension 1.35 or newer, the first browser call gives a one-time code to paste in the extension (see [Privacy](#privacy)). |
| `BROWSER_MCP_NO_HINTS=1` | Turns off the one-time star hint: one line on stderr the first time the server runs on this machine, with a link to star the repo. The line is also skipped when `CI` is set. The server writes a local marker file and makes no network call. |

## 47 Tools

### Navigation & Content
| Tool | Description |
|------|-------------|
| `browser_navigate` | Navigate to URL (reuses tab, or `new_tab=true`). On "Leave site?" it answers Stay and says so (`beforeunload-blocked`); `leave_page=true` leaves; an armed `browser_handle_dialog` answers instead (a dismiss, or an accept armed with `leave_page`). A new tab opens in the background (`active: false`); with no active tab the call answers `no-active-tab` instead of guessing another tab |
| `browser_get_page_content` | Get page text or HTML |
| `browser_screenshot` | Screenshot via Chrome Debugger (works even when tab isn't focused; a covered window answers `window-covered`). A `path` must end in `.png`, and an existing file is replaced only with `overwrite: true` |
| `browser_execute_script` | Run JavaScript in the page's own context, through the Chrome debugger (CSP-strict sites too) |
| `browser_extract_list` | Read the rows of a long/virtualised list by scrolling its container until no new rows appear; scrolls with real wheel events in the active tab, so feeds that load on wheel (Threads, X) load; in a hidden page (a background tab) a list that loads while scrolling stops early, and `reached_end` is false |

### Interaction
| Tool | Description |
|------|-------------|
| `browser_click` | Click via CSS or text selector (`text=Submit`, `button:text(Next)`); a text selector looks in an open modal dialog first, and it answers `covered` instead of clicking when the mouse would not reach the target |
| `browser_fill` | Fill input fields (works on CSP-strict sites); with a text selector, nothing is typed (`covered`) when the mouse would not reach the field |
| `browser_press_key` | Keyboard events (Enter, Tab, Escape, modifiers). From 1.33 Enter acts like the real key: it submits the form from a text field, presses a focused button and adds a line break in a textarea; Space types a space, presses a focused button and ticks a checkbox (before, neither key did any of these). Key codes follow the US layout ("," is 188 `Comma`); shifted characters such as `<` are sent with Shift, capital letters without. With ctrl or meta: a, c, x, v, z, y are sent as Chrome's select all, copy, cut, paste, undo, redo commands |
| `browser_scroll` | Scroll to element or by pixels |
| `browser_wait` | Wait for an element or text to be visible: a match that is hidden, closed, clipped or off the page does not count (`on_page_but_hidden`); `state: "attached"` waits for it to exist. An extension older than 1.33 does not check visibility: a default wait then answers `visible: "unknown"`, and with `state: "attached"` there is no `visible` field |
| `browser_hover` | Hover for tooltips/dropdowns; answers `covered` when the mouse would not reach it |
| `browser_select_option` | Native `<select>` + custom dropdowns (Angular Material, React Select); a custom trigger or option the mouse would not reach is not clicked (`covered`) |
| `browser_set_combobox` | Autocomplete/combobox: type query → wait for filtered listbox → click option (multi-value chip support). Use when `browser_select_option` fails on lazy-rendered options |
| `browser_set_date` | Robust date inputs: tries native value-set → masked typing → calendar-picker navigation (MUI/AntD/react-datepicker/Lexical). Use when `browser_fill` fails on date fields |
| `browser_dismiss_overlays` | Bulk-dismiss popups/modals/tooltips/banners via aria-label/text/×-char heuristics. `non_critical` mode preserves dialogs with form data |
| `browser_handle_dialog` | Accept/dismiss native alert/confirm/prompt/"Leave site?" dialogs: answers one the extension saw open, or arms for the next (one that opened before anything listened cannot be answered from here). An arming lasts at most 30 s and is dropped when a new document loads or becomes active in the tab (a reload or a prerendered page too, not an address change within the page) or the session moves to another tab; "Leave site?" is accepted only with `leave_page: true`, and a confirm or prompt only with an `action` (without one, only an alert is accepted: `action-required`) |
| `browser_double_click` | True double-click (two trusted press/release pairs); answers `covered` when the mouse would not reach it |
| `browser_right_click` | Right-click to open page-level context menus; answers `covered` when the mouse would not reach it |
| `browser_click_xy` | Escape hatch: click at raw viewport coordinates (CSS pixels) with trusted mouse events |
| `browser_batch` | From 1.35: run up to 25 steps in one call, each a browser_ tool with its own arguments (navigate, fill, click, wait, read). The whole list is checked before anything is sent; a failure stops it, after an uncertain step only reading steps still run and it stops before the next action, and it says which steps ran and which did not. `browser_ask_user`, `browser_solve_captcha` and a few others cannot be steps. Needs the 1.35 extension. |
| `browser_reattach_debugger` | Recovery: force-detach and re-attach the Chrome debugger on the current tab |

### Tabs & Frames
| Tool | Description |
|------|-------------|
| `browser_list_tabs` | List session's tabs only |
| `browser_switch_tab` | Switch to tab by ID; Chrome stays where it is unless `bring_to_front: true` |
| `browser_close_tab` | Close tab (session-owned only). The last tab in Chrome's last window leaves an empty tab, so Chrome stays open; a tab Chrome does not close within 4 s (a "Leave site?" prompt) answers `tab-not-closed` |
| `browser_get_new_tab` | Get the tab one of your tabs opened since your last click, key press, script or list choice (OAuth popups, target=_blank) - with extension 1.35 or newer it waits briefly (an older one answers at once with the most recent new tab, whenever it opened, or not-ours); a new tab the user opens with Ctrl/Cmd+T is never returned |
| `browser_set_group_label` | From 1.35: name your session's tab group (and its colour), kept when Chrome restarts the extension. Needs the 1.35 extension |
| `browser_list_frames` | List iframes on page |
| `browser_select_frame` | Run JavaScript in a specific iframe, also one from another site, through the Chrome debugger |

### Data & Network
| Tool | Description |
|------|-------------|
| `browser_fetch` | HTTPS request from the extension (bypasses the page's CORS and CSP), without your browser cookies (none are sent, none are stored) - pass a token in headers; plain http only to 127.0.0.1 |
| `browser_wait_for_network` | Wait for specific API call to complete |
| `browser_network` | From 1.35: capture a tab's requests (`start`), list them with status, type and time and read chosen response bodies (`read`), end it (`stop`). Request bodies are not captured, and secrets are redacted by name and shape before anything leaves the extension |
| `browser_pdf` | From 1.35: save the current tab as a PDF file (Chrome's Print → Save as PDF, without the dialog, headers or footers). `path` is required, must end in `.pdf` and stay inside the working directory; an existing file is only replaced with `overwrite: true`. Paper size, orientation, scale, page ranges, backgrounds and the page's own `@page` size can be set |
| `browser_recording` | From 1.35: record the session's tab as a video file (MP4, H.264, no sound) without bringing Chrome forward: `start` with a `path` (must end in `.mp4` and stay inside the working directory; an existing file is only replaced with `overwrite: true`), `status` while it runs, `stop` to finish the file. While it records, the tab group's name and the extension icon show REC, and Chrome shows a notification. Only the session's own tab is recorded, never yours; the file stays playable if the recording ends early, and the answer holds only numbers and the path, never pictures. A tab that is not the active tab in its window records at about 0.4 frames a second (measured on Windows with Chrome 158) |
| `browser_emulate` | From 1.35: show the tab the way another device sees it (Chrome's DevTools emulation): `preset` `phone`, `tablet` or `desktop`, or your own `width` and `height`, plus pixel density, mobile mode, touch, user agent and light/dark colour scheme. One call replaces the tab's whole emulation, `reset: true` clears it, and it ends with the tab, with the chat's connection, or when the user stops all agents |
| `browser_extract_token` | Open a known provider's API page and get instructions for finding or creating the token there (9 providers, below); it reads nothing itself |

### CAPTCHA Solving
| Tool | Description |
|------|-------------|
| `browser_solve_captcha` | Detect CAPTCHAs and work through them one step per call. Reports a visible reCAPTCHA checkbox or image challenge, hCaptcha, Turnstile, FunCaptcha; an invisible reCAPTCHA, hCaptcha or Turnstile has nothing to click and is reported as `invisible`, not found. Actions: `detect`, `click_checkbox` (tries the reCAPTCHA checkbox), `click_grid` (clicks the reCAPTCHA cells you choose; it returns no image, so take a screenshot first), `ask_human` (returns the message to show with `browser_ask_user`) |

### Human-in-the-Loop
| Tool | Description |
|------|-------------|
| `browser_ask_user` | Ask you to act or answer: a small card you can drag aside while you log in or solve a CAPTCHA, or a dialog with fields for a 2FA code. The page can see what you type into it, so it is for secrets that belong to that page. It needs a page that loaded: on Chrome's error page or about:blank it fails at once and shows nothing. It makes the tab active and restores a minimized window, but does not bring Chrome in front of other apps. |

### Data
| Tool | Description |
|------|-------------|
| `browser_get_cookies` | Get cookies for a site this session has open |
| `browser_set_cookies` | Set cookies for a domain |
| `browser_get_local_storage` | Read localStorage from page |
| `browser_set_local_storage` | Write localStorage values |
| `browser_console_logs` | Capture console.log/warn/error messages from page |
| `browser_upload_file` | Upload files to `<input type="file">` via Chrome Debugger API (no dialog). Needs "Allow access to file URLs" for the Agent360 Browser MCP extension, which is off by default for Chrome Web Store installs and also lets the extension open any local file as a page, so turning it on is your call; otherwise attach the file yourself. A "Not allowed" error from the handoff is reported as `file-access-off` unless Chrome confirms that file access is on |
| `browser_drop_file` | Upload via drop-zones: uses the target if it is a file input, then a hidden `<input type="file">` inside it; with none it clicks the target and intercepts the native file chooser. Other file inputs on the page do not get the file. The answer describes the input used, and says `cleared_by_page` when the page emptied the field after its change handler saw the file. Use when `browser_upload_file` fails because the zone has no visible input. Needs the same switch |

### Diagnostics & feedback
| Tool | Description |
|------|-------------|
| `browser_provide_feedback` | Self-check + report in one call. Compares the connected extension against this server and detects **more than one Browser MCP extension connected at once**, also the same extension connected more than once (for instance from several Chrome profiles or browsers); with `BROWSER_MCP_CHECK_NPM=1` it also compares this server against the latest on npm - the three things that explain most "it just stopped working" moments. Returns a verdict (`current` / `outdated` / `conflict` / `disconnected` / `idle` / `unknown`), concrete fix steps, and a pre-filled issue link for whatever is genuinely missing. Your agent calls it on its own whenever a tool blocks it |
| `browser_about` | Project info + pre-filled links to submit a wish, use-case, or bug. From 1.31 it also lists the Browser MCP installations connected to the chat: the profile name from the popup, the installation id and the version. From 1.33 it also lists the chat's partitions |

### Parallel agents
| Tool | Description |
|------|-------------|
| `browser_partition` | From 1.33: `action: "new"` gives a parallel agent its own partition (own port, tab group and active tab) and answers an id like `p1`; `action: "close"` closes its tabs and frees its port. Every tool that reaches the browser takes `partition` - see [Parallel agents in one chat](#parallel-agents-in-one-chat) |

## Multi-Session Support

Each Claude Code conversation gets its own MCP server on a unique port (9876-9895). The Chrome extension connects to all active servers simultaneously.

**Need more than 20 at once?** The range is a setting, not a hard limit, but both halves have to agree.
Set `BROWSER_MCP_MAX_PORT` in every chat's MCP config, set `bmcpPorte` to the same range in the
extension's storage, then reload the extension: it reads the range only when it starts. Change only the
server side and chat 21 binds a port the extension never looks at, so the browser goes quiet in that chat
with nothing to explain it. 100 is plenty; the hard cap is 200. Every extra port costs your browser one
refused connection every two seconds, whether you use it or not, so do not widen it for fun.

```
Claude Session 1 ←(stdio)→ MCP :9876 ←(WS)→
Claude Session 2 ←(stdio)→ MCP :9877 ←(WS)→  Chrome Extension → Browser
Claude Session 3 ←(stdio)→ MCP :9878 ←(WS)→
```

- **Session isolation** - each session gets a color-coded Chrome Tab Group
- **Tab ownership** - sessions can only see and control their own tabs
- **Auto-cleanup** - processes exit when Claude Code closes the conversation
- **Ports are taken on demand** - a server binds its port on the first browser call, not
  at startup, and releases it 5 minutes after its last tab closes. A chat that never
  touches the browser never occupies a slot.

### Several Chrome profiles

The Chrome Web Store extension has the same id in every Chrome profile, so before 1.31 the server could not tell your
profiles apart: with the extension enabled in two of them, commands went to one, and which one could change. From 1.31
each installation (one per Chrome profile) reports an installation id, and you can give it a name in the extension popup
under "This Chrome profile". Set `BROWSER_MCP_PROFILE=<name>` in a client's MCP config, and that client drives that profile.

| Situation | What the agent gets |
|---|---|
| One connected installation has the name | Commands go to it, and the chat stays with that installation from the first command |
| None has the name yet | The call first waits for it: about 7.5 seconds, and up to about 17.5 seconds when the port opened in the last 10 seconds (a chat's first browser call: the 2.5 seconds below plus a doubled wait), then `profile-not-connected` with the installations it can see; `profile-routing-unsupported` when every connected extension is older than 1.31 |
| Two or more have the name, or one installation is connected twice | `profile-ambiguous`, without waiting further. Also without `BROWSER_MCP_PROFILE`, an installation connected twice is refused |
| The installation the chat was driving goes away | Calls in flight fail at once, as before. The next call answers `profile-disconnected`; only the call after that picks again (or, without `BROWSER_MCP_PROFILE` and with more than one named installation connected, answers `profile-not-chosen`). If the same installation comes back in time, the chat simply continues |
| No `BROWSER_MCP_PROFILE`, and more than one connected installation has a name | From 1.35: `profile-not-chosen`, with the connected names in `profiles`. Nothing is sent and nothing is chosen, so a chat never acts in a profile it did not choose; the answer says how to choose (set `BROWSER_MCP_PROFILE`, or open a partition with `profile`). This holds for every call that would choose, also the one after `profile-disconnected`. A chat that already drives an installation keeps it when another named one connects later. `browser_partition` `new` without `profile` follows the same rule when the chat drives no installation yet: `profile-not-chosen`, and no partition is created; when the chat drives one, the partition drives that one |
| No `BROWSER_MCP_PROFILE`, and one installation, or several with no name at all | The first choice is made as before (the newest extension version; on a tie, the one that connected last); with several installations the next answer says which one it took, and the chat stays with it |
| No `BROWSER_MCP_PROFILE`, one connected installation has a name, and one or more have none | The server still chooses, as in 1.33: the newest extension version; on a tie, the one that connected last. That can be an installation without a name, not the named one. The next answer says which one it took, and the chat stays with it. To be asked instead, give every profile a name in the popup (then the call answers `profile-not-chosen`), or set `BROWSER_MCP_PROFILE` |

A chat's first browser call waits until the port has been open for about 2.5 seconds before it chooses, so every Chrome
profile has had one scan (every 2 seconds) to connect; without that, the profile that happened to connect first could be
chosen without a word. The margin is about half a second on an idle machine: a profile whose scan comes later than that,
for instance on a heavily loaded machine, can still be missed by the first choice, and the chat then stays with the
profile that did connect. In all of these error answers nothing was sent to Chrome (`sent: false`), and the server never moves to another
profile on its own: a call that was already waiting when the chat's installation went away gets `profile-disconnected` too. `browser_about` lists what is connected. Renaming in the popup does not drop any connection or running call; a
chat that is already driving the installation keeps driving it. The name is a choice, not a key: the extension's greeting
is not signed, and another program on your machine can claim any name (see Privacy below).

### Parallel agents in one chat

From 1.33 (the idea and the first version are [@ugbodagadave](https://github.com/ugbodagadave)'s, [#20](https://github.com/agent360dev/browser-mcp/pull/20)).
Agents that share one chat - a coordinator and its subagents - also share that chat's tab group and active tab, so they take
over each other's tabs. `browser_partition` with `action: "new"` gives each of them its own partition: the server opens one
more port in the same range, the extension connects to it like to any other, and the partition gets its own tab group and
active tab. It answers an id like `p1`, and that agent passes `partition: "p1"` to every browser tool it calls, including
`browser_extract_token`. Calls without `partition` go to the default partition, as before.

| Situation | What the agent gets |
|---|---|
| `new` | The partition chooses its Chrome profile right away, by the rules above: `profile` in the call, otherwise `BROWSER_MCP_PROFILE`. Without either, from 1.35 it drives the installation the chat already drives, and never another one: if that installation does not connect to the partition's port, the answer is `profile-not-connected` with `follows` naming it, and no partition is created; if it goes away later, the partition waits for it (`profile-disconnected`) instead of choosing anew. Only when the chat drives none yet does the partition choose by the rules above. It takes a few seconds (the extension scans for new ports every 2 seconds). If the profile is not connected, the answer is the `profile-*` error, no partition is created and its port is released. If the partition is closed while `new` is still creating it, `new` answers `partition-closed` |
| A fifth open partition | `partition-limit`: at most 4 per server, because the ports are shared by every chat on the machine |
| Every port in the range taken | `port-capacity-exhausted`, and no partition |
| `close` | Its tabs are closed through its own connection and its port is released. `port_released`, and `tabs_closed: true` only when the extension confirmed it, or when no tool call ever used the partition (it then has no tabs, and the extension is not asked); otherwise `"unknown"` (the extension still closes them when the connection ends, but the server cannot see it). A command on the partition that is still waiting for the extension's answer when close releases the port answers `partition-closed` with `sent: true` (it may have been carried out); one the extension answers before that, while close is still closing the tabs, gets its normal answer |
| A call with an unknown or closed id | `partition-not-found` or `partition-closed`, `sent: false`; also `partition-not-found` for the id of a partition `new` is still creating. The call never goes to the default partition instead, and ids are never reused while the server runs (after a restart, numbering starts at `p1` again) |

A partition's commands carry no process id, so the extension never hands one partition's tabs to another. `browser_about`
lists the partitions. The extension keeps each partition's tabs apart from a new connection on the same port: a late clean-up
for a connection that has gone closes only that connection's tabs (1.33).

### Running the agent on another machine

The extension only connects to `127.0.0.1`, deliberately - it will not talk to a remote
WebSocket. If your MCP gateway runs on a different box than your browser, forward the port
range over SSH.

Recipe below contributed by [@bkuri](https://github.com/agent360dev/browser-mcp/issues/1),
who ran into exactly this and solved it. Linux + systemd; needs `autossh` locally and your
public key already on the server:

```ini
# ~/.config/systemd/user/browser-mcp-tunnel.service
[Unit]
Description=SSH tunnel for browser-mcp WebSocket (ports 9876-9895)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/bin/sh -c '/usr/bin/autossh -M 0 -N \
  -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -o ExitOnForwardFailure=yes -o LogLevel=ERROR \
  $(for p in $(seq 9876 9895); do printf " -L %s:127.0.0.1:%s" "$p" "$p"; done) \
  server-name'
Restart=on-failure
RestartSec=5
Environment="AUTOSSH_GATETIME=0"

[Install]
WantedBy=default.target
```

Replace `server-name`, then `systemctl --user enable --now browser-mcp-tunnel.service`.

> The original recipe listed ports 9876-9885 by hand - the range was ten back then. It is
> twenty now, so the loop above generates them instead of hard-coding a list that goes
> stale the next time the range changes.

## Built-in Provider Integrations

`browser_extract_token` opens the provider's API page and returns instructions for finding or creating the credentials. It reads nothing itself, and for HubSpot, Slack, Shopify and LinkedIn the page is a settings or app list on the way to the token, not the token page itself. Any other provider answers `Unknown provider`.

| Provider | Token Format | Dashboard |
|----------|-------------|-----------|
| Stripe | `sk_test_...` / `sk_live_...` | stripe.com/apikeys |
| HubSpot | `pat-...` | app.hubspot.com |
| Slack | `xoxb-...` | api.slack.com/apps |
| Shopify | Admin API token | admin.shopify.com |
| Pipedrive | UUID | app.pipedrive.com |
| Calendly | JWT | calendly.com |
| Mailchimp | `...-us1` | admin.mailchimp.com |
| Google | OAuth Client | console.cloud.google.com |
| LinkedIn | Client ID/Secret | linkedin.com/developers |

## Architecture

```
extension/
  manifest.json       # Manifest V3
  background.js       # Service worker - Chrome API dispatcher, session tab groups
  offscreen.js        # Persistent WebSocket bridge (multi-port scanning)
  popup.html/js       # Status UI - sessions, tabs, action log

mcp-server/
  index.js            # MCP server (stdio) + WebSocket client
  tools.js            # 47 tool definitions
  bin/cli.js          # Install CLI
```

### How It Works
1. Claude Code starts → spawns MCP server via stdio
2. MCP server binds the first free port (9876-9895) the first time a tool needs the browser
3. Extension's offscreen document scans ports every 2s
4. WebSocket connection established
5. Commands flow: Claude Code → MCP → Extension → Chrome APIs
6. Process auto-exits when Claude Code closes (stdin detection)

## Keeping it updated

Browser MCP has two parts, and they update independently - how the **extension** updates depends on how you installed it:

| Part | Install method | How it updates |
|------|----------------|----------------|
| **MCP server** | `claude mcp add` or any client config with `@latest` | **Automatic.** Runs via `npx @agent360/browser-mcp@latest`, so every Claude Code session pulls the newest from npm. Nothing to do. |
| **Extension** | **Chrome Web Store** | **Automatic, with separate delivery and activation steps.** Google must approve each version, then Chrome decides when to download it. On Chrome's update notification, a running version 1.34 or newer reloads when no command is running and at least 30 seconds have passed since the last command completed in that background worker. An unfinished command or repeated activity can postpone this indefinitely. The pending version is saved in session storage; the heartbeat, scheduled once a minute, retries after suspension. A fresh worker has no command history and may reload immediately. There is no fixed time for approval, download or activation. Older installed versions must first reach 1.34; reloading the extension or restarting Chrome can activate an already downloaded update. |
| **Extension** | **Unpacked** (`npx … install` or manual zip) | Chrome does not fetch store updates for unpacked extensions. On server startup, a newer npm package copies files into an existing `~/.browser-mcp/extension/` and requests a reload on a usable connection. This updates the loaded extension only if Chrome uses that folder. To update manually, run `npx @agent360/browser-mcp@latest install` for that folder, or extract a new zip into the folder Chrome actually loads, then open `chrome://extensions` → Browser MCP → **↻ reload**. |

**Not sure which you have?** Check Browser MCP's installation source in `chrome://extensions`: installed from the Chrome Web Store, or loaded unpacked from a local folder. For unpacked installs, check which folder Chrome loads before replacing files.

**Want automatic updates?** Install the extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl), then run `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` to register the server. The server requests the latest npm release when it starts; the extension follows the store delivery and idle activation steps above.

## Troubleshooting

**"Chrome extension not connected"**
- Check extension is loaded in `chrome://extensions`
- Click the extension popup → "Reconnect"
- Wait 2-3 seconds for port scan

**Screenshot fails**
- Uses the Chrome Debugger API for your session's own tab (works even when the tab isn't focused)
- From 1.29.1 there is no fallback that captures whichever tab happens to be visible: if the debugger can't produce a frame, the call fails. (1.29.0 and earlier could fall back to the visible tab.) Run `browser_reattach_debugger` and try again

**Click doesn't work on SPA**
- Try text selector: `browser_click("text=Submit")`
- Uses real mouse events via Chrome Debugger API automatically

**Upload fails with "Not allowed"**
- Chrome only hands a file to the page when "Allow access to file URLs" is on for the Agent360 Browser MCP extension (chrome://extensions, Agent360 Browser MCP, Details). It is off by default for Chrome Web Store installs
- The switch also lets the extension open any local file as a page, so turning it on is your call; otherwise attach the file yourself
- From 1.30.2 a "Not allowed" error from the handoff is reported as `file-access-off` unless Chrome confirms that file access is on

**Stale processes**
- Processes auto-exit when Claude Code closes (stdin detection)
- Idle timeout: 4 hours without commands → auto-exit. From 1.35, `BROWSER_MCP_IDLE_TIMEOUT_HOURS` sets a longer limit (`24`), or `0` turns it off (see [Environment variables](#environment-variables))
- Manual cleanup: `lsof -i :9876-9895 | grep LISTEN`

## 💡 Help Shape Browser MCP

Browser MCP is built in the open and shaped by the people using it.

### Browse what others want / built
- 💡 **[Wishlist →](WISHLIST.md)** - features people are asking for
- 🎯 **[Use-cases →](USE_CASES.md)** - what others have built (LinkedIn ICP scraping, vendor research, daily ops, …)

### Contribute in 30 seconds
- 💡 [Wish for a feature](https://github.com/agent360dev/browser-mcp/issues/new?template=wish.yml)
- 🎯 [Share a use-case](https://github.com/agent360dev/browser-mcp/issues/new?template=use-case.yml)
- 🐛 [Report a bug](https://github.com/agent360dev/browser-mcp/issues/new?template=bug.yml)
- 🌱 [Good first issues](https://github.com/agent360dev/browser-mcp/issues?q=is%3Aissue+is%3Aopen+label%3A%22good%20first%20issue%22) - the `good first issue` label. How a change lands is in [CONTRIBUTING.md](CONTRIBUTING.md).

Or just **ask Claude** - it knows about the `browser_about` tool and will draft the report and hand you a link to review and submit when you say things like *"I wish browser-mcp could …"* or *"share my browser-mcp use-case"*.

### If it works for you

[![Chrome Web Store users](https://img.shields.io/chrome-web-store/users/jdehgalffmffhfhmmhaokfbfnafnmgcl)](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl) use the extension, and 4 have rated it. If it saved you a login dance, a ⭐ on GitHub or a line in the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl/reviews) helps the next person find it.

## Sister project

The same idea, for the rest of your Mac. This drives your browser. [Agent360 Computer MCP](https://github.com/agent360dev/computerMCP) ([computermcp.dev](https://computermcp.dev)) drives everything
else on macOS - menus, windows, the Dock, any app's accessibility tree - with the same
stance: password fields are blacked out in memory before a screenshot is written, writes
go through a consent gate, and every action lands in an append-only log. It runs in the
background by default: the tools that could take over your screen are not offered unless
you ask for them.

MIT · macOS.

## Privacy

The point of this tool is that your browsing stays in your browser. There is no
account and no server of ours between you and the page.

- **Page content** - what a tool reads from a tab goes to the MCP client you
  configured, and nowhere else. We never see it.
- **Cookies, local storage and tokens** are not copied anywhere by default, and
  the server keeps no copy of them - but they are reachable. Three tools read
  them directly (`browser_get_cookies`, `browser_get_local_storage`,
  `browser_extract_token`), two more write them (`browser_set_cookies`,
  `browser_set_local_storage`), and three more can get
  to the same data another way: `browser_execute_script` runs in the page and
  can read `document.cookie`, and `browser_get_page_content` and
  `browser_extract_list` will carry a token that the page itself puts in the
  DOM. When any of them runs, that value goes to your MCP client like any other
  tool result. Nowhere else, and never to us.
- **The software collects nothing.** No identifiers, no usage counts, no crash reports, no
  analytics in the extension or the server.
- **Your agent's own reports.** `browser_provide_feedback` returns its report to
  your AI client like any other tool result, and it tries to add one line per new
  report to `~/.browser-mcp/feedback.jsonl` on your machine: the time, the kind,
  the tool, what the agent says happened, what it tried and what worked in the
  end, the page's origin and path, version numbers, a short diagnosis, the number
  of connected extensions and a fingerprint used to skip repeats. In the three
  things the agent wrote (what happened, what it tried, what worked), email
  addresses and numbers of six or more characters are replaced with `[email]` and
  `[number]` first, in the file and in the pre-filled issue link it returns; the
  page address is only cut to origin and path. The server does not submit the
  report. Opening the link sends its contents to GitHub; an issue is created only
  when you submit it. Delete the file to clear it.
- The bridge between the extension and the MCP client runs on `localhost`, on
  the same machine; the server reaches the network only for the npm version check
  you can turn on with `BROWSER_MCP_CHECK_NPM=1`. From 1.35 that bridge is **paired**:
  the first time, you paste a one-time code from your agent into the extension, and
  after that both sides prove a shared key on every connection. The extension runs
  nothing for a server that cannot prove it, such as a program on another user
  account. A program running as you can still read the server's key in
  `~/.browser-mcp/pairing`: Browser MCP does not protect you from software you
  already run. An extension older than 1.35 cannot pair; the server still serves
  it, with a warning in every answer, until this computer has completed one pairing (and not
  while a newer extension on the same port waits to pair).
- **JavaScript your agent sends** (`browser_execute_script`, `browser_select_frame`)
  runs only through Chrome's Debugger API (1.31), in a tab of the agent's session;
  it is not part of the extension, and Chrome shows its notice that the extension is
  debugging the browser. `browser_list_tabs` returns the addresses and titles of the
  session's tabs to your MCP client; Browser MCP does not read Chrome's history.
- The profile name you set in the extension popup (1.31) and the installation id
  are labels for choosing a Chrome profile, not credentials. The extension sends
  the id to every Browser MCP server on the port range, and from 1.35 the name only
  to a server that has proved the pairing key; another program on the machine can
  claim the same name. The id is random, created once
  per Chrome profile and kept in the extension's local storage. Both appear in
  `browser_about` and in the `profile-*` error answers, so they go to your agent
  like any other tool answer - and from there to the model provider your agent
  uses.

Full policy: https://browsermcp.dev/privacy

## Also by Agent360

- **[Computer MCP](https://computermcp.dev?ref=browsermcp-readme)** ([GitHub](https://github.com/agent360dev/computerMCP), [npm](https://www.npmjs.com/package/@agent360/computer-mcp)) - Your AI agent uses your Mac like you do. Free, open source, runs locally.

## License

MIT - [Agent360](https://agent360.dk)
