// KILDE: https://developers.openai.com/codex/mcp (canonical; redirects to https://learn.chatgpt.com/docs/extend/mcp?surface=cli - verified 15/7: `codex mcp add <name> -- <command>` syntax, `~/.codex/config.toml` default path, `[mcp_servers.<name>]` TOML table, `/mcp` verify command, and config shared across ChatGPT desktop app / Codex CLI / IDE extension; re-verified 4/12: «By default this is ~/.codex/config.toml», the desktop app's Settings → MCP servers → Add server (STDIO) and /mcp in the composer. CODEX_HOME: https://learn.chatgpt.com/docs/config-file/environment-variables «Sets the root for Codex state, including config … If you set it, the directory must already exist.») Codex CLI 0.179.0 maalt 22/12-2026: standardfristen for opstart udloeb ved kold npm-cache; 120 er ikke maalt som nok, 600 var.

# Install Browser MCP for OpenAI Codex
*Suggested meta description: "Four steps. Codex drives the Chrome you are already signed in to, with your cookies and logged-in sessions intact."*


**Give Codex control of your real, already-logged-in Chrome in four steps.** Your cookies, your sessions, your 2FA, instead of a blank headless browser that gets blocked on every login wall.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version).

Last run: Codex CLI 0.164.0 on Linux, 2026-12-27, with `required = true`

## The whole thing, in four steps

**1 - Install the Chrome extension.** One click from the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl); [Updates follow store approval, Chrome download and idle activation](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated). No store? The unpacked install is further down.

**2 - Add the MCP server to Codex.** Paste this in a terminal. Required - the extension does nothing on its own:

```bash
codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest
```

Then add these two lines under `[mcp_servers.browser-mcp]` in `~/.codex/config.toml` (`codex mcp add` does not set them; from 1.38, `npx @agent360/browser-mcp install` does in a new entry). Without them Codex stops waiting after 60 seconds, and you have up to 2 minutes to answer when the agent asks you for a code:

```toml
tool_timeout_sec = 180
startup_timeout_sec = 60
```

**3 - Restart your Codex session.** That is what starts the server. The extension shows no badge until step 4 - the server only takes a port the first time your agent actually uses the browser. A green badge with the number of connected agents appears then (if your agent gives you a one-time code, it shows PAIR until you have pasted it and pressed Pair); nothing on the icon before that is normal. (The icon itself never changes colour - it is the badge that turns green.)

**4 - Say this, to check it worked.** Paste it to Codex:

> Open example.com and take a screenshot.

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type. A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): the icon shows **PAIR**, so click it, paste the code within 10 minutes, press **Pair**, then say it again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). With an extension older than 1.35, the calls may still work, with a warning, until Chrome has updated it.

You get an image back instead of *"I don't have browser access"*. **That's it - you're running.** → [What else to say](#now-what-things-to-actually-say)

Everything below is the long version.

## Install

### Step 1: Load the Chrome extension (one-time)

The MCP server needs a companion Chrome extension to actually drive the browser - this part is identical no matter which MCP client you use.

**Recommended - Chrome Web Store (auto-updates, zero config):**

1. [Install from the Chrome Web Store →](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)
2. No Developer mode needed. Chrome downloads approved updates; a running version 1.34 or newer activates them when idle; [update details](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated).

**Alternative - manual load (no Chrome Web Store account, or you want the dev version):**

1. [Download the latest release zip](https://github.com/agent360dev/browser-mcp/releases/latest) and unzip it anywhere
2. Open Chrome → `chrome://extensions`
3. Toggle **Developer mode** on (top right)
4. Click **Load unpacked** (top left) and select the unzipped folder
5. The Agent360 Browser MCP icon appears in your toolbar

With the manual zip route, Chrome does not fetch store updates. Download a new zip, extract it into the folder Chrome actually loads, then click **↻ reload** on `chrome://extensions`.

### Step 2: Add the MCP server to Codex

```bash
codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest
```

This writes a `[mcp_servers.browser-mcp]` entry to `~/.codex/config.toml` (Codex's own config command does the writing). That command sets no timeouts, and running it again replaces the whole entry, your own lines included. From 1.38, `npx @agent360/browser-mcp install` sets the two timeouts itself in a new entry. After `codex mcp add` alone, or in an older entry, add the last two lines below by hand, or write the whole entry yourself:

```toml
[mcp_servers.browser-mcp]
command = "npx"
args = ["@agent360/browser-mcp@latest"]
tool_timeout_sec = 180
startup_timeout_sec = 60
```

Unless you set these, Codex waits 60 seconds for a tool call. For a server to start it waits 10 seconds by its documentation, and Codex CLI 0.179.0 waited 30. But `browser_ask_user` can wait up to 125 seconds for your answer, and the first `npx` start can take longer than that.

Default location: `~/.codex/config.toml` on Mac/Linux (`%USERPROFILE%\.codex\config.toml` on Windows). You can also scope it to one project with a `.codex/config.toml` in that repo, if it's a trusted project.

**No `codex` command - only the ChatGPT desktop app?** From 1.38, run `npx @agent360/browser-mcp install`. It uses `codex mcp add` when it finds it; without it, it writes the same `[mcp_servers.browser-mcp]` entry into `config.toml` itself. It only does that when the Codex folder already exists (`~/.codex`, or `CODEX_HOME` if you set it), and only by adding to the end of the file. A file that already has a `browser-mcp` entry is left as it is. A file it cannot read safely, a read-only file and a file with other hard links are never touched - for those it prints the lines for you to add. Or add it in the app: **Settings → MCP servers → Add server**, choose STDIO, set **Command to launch** to `npx` and add the argument `@agent360/browser-mcp@latest`.

### Step 3: Restart Codex and verify

Restart your Codex CLI session (or the ChatGPT desktop app) so it picks up the new server, then in the composer type:

```
/mcp
```

`browser-mcp` should show up connected, with its tools listed. That's it - no API keys, no cloud account, nothing sent to us.

**No tools listed?** The first start downloads the package with `npx`, and that can take longer than Codex waits for a server to start (Codex CLI 0.179.0 waited 30 seconds by default). Raise `startup_timeout_sec` under `[mcp_servers.browser-mcp]` in `~/.codex/config.toml` and restart Codex.

**Codex says it has no browser tools when you give it a prompt right at the start?** For a server whose tool list it has not saved yet, Codex waits about one second by its documentation (`mcp_optional_startup_grace_ms`), and starting the server with `npx` can take longer than that. Add `required = true` under `[mcp_servers.browser-mcp]`: Codex then waits for the server, up to `startup_timeout_sec`, and does not start if the server isn't ready by then. This matters most for `codex exec`.

### Now what - things to actually say

Nothing happens until you ask, and the hardest part of a new tool is knowing what to ask for. Start here:

> Open example.com and take a screenshot.

If you get an image back instead of *"I don't have browser access"*, both halves are talking. If a one-time code comes back instead, paste it in the extension, press **Pair**, then say it again. Then:

> Open Gmail and tell me who sent my last 3 emails.

The one that shows the difference - it works because it is *your* browser, already signed in.

> Go to my analytics dashboard, pull this month's numbers, and put them in a table.

A dashboard you are signed into in this Chrome. No API key, no export, no integration to build first.

Where a prompt says example.com, put your own site.

> Fill in the signup form at example.com/signup with my details. Stop and ask me before anything sensitive.

You stay in the loop - the agent can pause and ask you before anything it should not decide alone.

The pattern: **many of the browser tasks you would do yourself, on sites you are already signed into.** Strongest where there is no API. [More examples](https://browsermcp.dev/#try).

## What your Codex agent can do

### The 2FA-killer move

This is what a fresh headless browser without your login can't do: Codex hits a login wall, reads the one-time code out of your own logged-in Gmail, and continues the sign-in - because it's driving *your* browser, not a fresh anonymous one. There is no email API to set up. Use it to operate platforms with no API, QA your own web app end-to-end against real auth, or work dashboards at human pace with you approving the sensitive steps.

### 51 tools, no server-side moving parts

| Category | What it gives your agent |
|---|---|
| **Navigation & content** | `browser_navigate`, `browser_get_page_content`, `browser_snapshot` (from 1.38: the page's elements with a selector for each), `browser_screenshot`, `browser_execute_script`, `browser_extract_list` |
| **Interaction** | `browser_click`, `browser_double_click`, `browser_right_click`, `browser_click_xy`, `browser_fill`, `browser_select_option`, `browser_set_combobox`, `browser_set_date`, `browser_dismiss_overlays`, `browser_hover`, `browser_scroll`, `browser_press_key`, `browser_wait`, `browser_handle_dialog`, `browser_batch` |
| **Tabs & frames** | `browser_list_tabs`, `browser_switch_tab`, `browser_close_tab`, `browser_get_new_tab` (for OAuth popups), `browser_set_group_label`, `browser_list_frames` / `browser_select_frame` |
| **Data & network** | `browser_get_cookies`, `browser_set_cookies`, `browser_get_local_storage`, `browser_set_local_storage`, `browser_fetch` (bypasses CORS from the extension), `browser_wait_for_network`, `browser_network`, `browser_pdf`, `browser_recording`, `browser_download` (from 1.38: saves a file the page offers into the working directory), `browser_emulate`, `browser_extract_token`, `browser_console_logs`, `browser_upload_file`, `browser_drop_file` |
| **CAPTCHA assistance** | `browser_solve_captcha` - detects reCAPTCHA v2/v3, hCaptcha, Turnstile and FunCaptcha; the agent can try the reCAPTCHA checkbox, click reCAPTCHA grid cells it chooses, or ask you to solve it with `browser_ask_user`, one step per call. No third-party solving service |
| **Human-in-the-loop** | `browser_ask_user` - a card you can drag aside while you log in or solve a CAPTCHA, or a dialog with fields for other answers, right inside the page · `browser_fill_secret` - from 1.38, for a password or a 2FA code: you type it in the extension's popup and the extension fills the field, so the agent never sees it · `browser_secret_to_keychain` - from 1.38, macOS: a key that a page shows goes into your keychain after you press Save in the extension's popup, and the agent is told that it was saved, never the value |
| **Meta & recovery** | `browser_about` - version and links to report a bug or wish · `browser_provide_feedback` - checks the install and drafts an issue · `browser_reattach_debugger` - recovery when actions start timing out |
| **Parallel agents** | `browser_partition` - from 1.33, gives a parallel agent its own tab group and active tab; every tool that reaches the browser then takes `partition` |

`browser_extract_token` opens the API page of 9 known providers (Stripe, HubSpot, Slack, Shopify, Mailchimp, Pipedrive, Calendly, Google, LinkedIn) and returns instructions for finding or creating the credentials there; it reads nothing itself: the agent finds the element that shows the key with `browser_snapshot` and keeps it with `browser_secret_to_keychain` (macOS only; elsewhere the person copies the key to where it is needed). Any other provider answers `Unknown provider`; open its page with `browser_navigate` and do the same.

Runs up to 20 concurrent browser sessions with color-coded Chrome tab groups, so parallel Codex tasks don't step on each other's tabs.

## Works with MCP clients that run local servers

Browser MCP is a standard stdio MCP server - it works the same whichever client is talking to it. The same `~/.codex/config.toml` entry is shared by the **ChatGPT desktop app**, **Codex CLI**, and the **Codex IDE extension**, so one setup unlocks all three - and `npx @agent360/browser-mcp install` writes that entry itself when the `codex` command is not installed. Outside the Codex/ChatGPT family it works identically with Claude Code, Claude Desktop, Cursor, Cline, Continue, or any other MCP client that runs local servers - same package, same extension, same `npx @agent360/browser-mcp` command, just wired in with that client's own config format instead of `codex mcp add`.

## FAQ

**Is this an official OpenAI integration?**
No - Browser MCP is an independent, open-source MCP server built by [Agent360](https://agent360.dk). It works with Codex because Codex speaks the standard Model Context Protocol, not because of any special partnership.

**Do I need Claude Code installed to use this with Codex?**
No. `codex mcp add` writes straight to Codex's own `~/.codex/config.toml` - nothing about this path touches Claude Code at all.

**Is my browsing data safe? What does the extension see?**
It runs on your machine. The extension talks to an MCP server on `127.0.0.1` that you started - nothing is sent to Agent360, and there is no telemetry or analytics. What your agent reads goes to your AI client and its model provider, like anything else you show it. Cookies and tokens are only pulled when your agent explicitly asks for them, one call at a time. Source is [open and auditable on GitHub](https://github.com/agent360dev/browser-mcp).

**How does CAPTCHA assistance actually work?**
Three steps the agent takes one call at a time: (1) `browser_solve_captcha` detects the kind and can click a reCAPTCHA v2 checkbox, (2) for an image challenge the agent takes its own screenshot and tells the tool which grid cells to click, (3) `browser_ask_user` brings the tab forward and asks you to solve it by hand, and the agent continues after your answer. Nothing is routed through a third-party CAPTCHA-solving service. We publish no solve-rate figure - we haven't benchmarked it rigorously enough to stand behind one.

**Is it really free?**
Yes - MIT-licensed, open source, no paywall, no account, no API key. Built by [Agent360](https://agent360.dk) as part of its developer-tools work.

**How do I remove it?**
`codex mcp remove browser-mcp` drops the entry from `config.toml`, then remove the extension from `chrome://extensions`. There's no global npm install to clean up - `npx` runs the server directly each time. Delete `~/.browser-mcp/` too: it holds a local problem log, the pairing keys (from 1.35) and, for an unpacked install, the extension files.

**What if I already have Browser MCP set up for Claude Code?**
The Chrome extension is shared - you only load it once, regardless of how many MCP clients point at it. You just need one more `codex mcp add` (or manual config.toml entry) so Codex starts its own copy of the server, and that copy finds the same extension.

---

by [Agent360](https://agent360.dk) · MIT License · [GitHub](https://github.com/agent360dev/browser-mcp) · [npm](https://www.npmjs.com/package/@agent360/browser-mcp)