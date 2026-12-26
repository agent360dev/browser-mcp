// KILDE: mcp-server/bin/cli.js (install registrerer med `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest`) - kontrolleret mod cli.js og en falsk claude-shim 26/9 (fuld review D). Claude Codes egen dokumentation er ikke hentet paa ny. Plugin-afsnittet (5/12): plugins/agent360-browser-mcp/.mcp.json + .claude-plugin/marketplace.json, kommandoerne fra `claude plugin --help` (2.1.263) og code.claude.com/docs plugin-marketplaces (gemt 4/12).
# Add Browser MCP to Claude Code
*Suggested meta description: "Four steps. Claude drives the Chrome you are already signed in to, so it can read and act on pages behind your logins."*


**Give Claude Code control of your real, already-logged-in Chrome - four steps.** 51 browser tools, your actual cookies and sessions, so it can work on 2FA-gated and login-gated sites where headless tools get blocked. MIT-licensed, free, and runs on your machine - no account, no telemetry, nothing sent to us.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version) and the `claude` command (Claude Code itself).

## The whole thing, in four steps

**1 - Install the Chrome extension.** One click from the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl); [Updates follow store approval, Chrome download and idle activation](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated). No store? The unpacked install is further down.

**2 - Add the MCP server.** Paste this in a terminal. Required - the extension does nothing on its own:

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

**3 - Restart Claude Code.** That is what starts the server. The extension shows no badge until step 4 - the server only takes a port the first time your agent actually uses the browser. A green badge with the number of connected agents appears then (if your agent gives you a one-time code, it shows PAIR until you have pasted it and pressed Pair); nothing on the icon before that is normal. (The icon itself never changes colour - it is the badge that turns green.)

**4 - Say this, to check it worked.** Paste it to Claude Code:

> Open example.com and take a screenshot.

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type. A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): the icon shows **PAIR**, so click it, paste the code within 10 minutes, press **Pair**, then say it again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). With an extension older than 1.35, the calls may still work, with a warning, until Chrome has updated it.

You get an image back instead of *"I don't have browser access"*. **That's it - you're running.**

Using Cursor, VS Code, Codex or Windsurf instead? Same server, that client's own config - [guides here](/docs/install-cursor). The rest of this page is the long version, plus [what to say next](#now-what-things-to-actually-say).


---

## Step-by-step install (Claude Code)

**Why two steps?** Browser MCP is two halves and both are required: a **Chrome extension** that drives the browser, and a **local MCP server** that Claude Code talks to. Chrome forbids extensions installing themselves from npm, and npm cannot install a Chrome extension - so neither half can install the other. If you already have the extension (e.g. from the Chrome Web Store), you still need Step 2; if you only run Step 2, you still need Step 1.

### Step 1 - Add the extension from the Chrome Web Store

[Install from the Chrome Web Store →](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl) - one click, no Developer mode. Chrome downloads approved updates; a running version 1.34 or newer activates them when idle; [update details](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated).

No store, or you want to load the files yourself? Use the [unpacked install](#unpacked-install-developer-mode) further down.

**Installed from the store and the icon says "Not connected"?** That is Step 2 missing - not a bug. Run the `claude mcp add` command in Step 2 and restart Claude Code. It still says "Not connected" until you ask Claude to use the browser once - that first call is what starts the connection.

### Step 2 - Register the MCP server with Claude Code

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

That is Claude Code's own MCP command, so the entry lands in the config Claude Code actually reads. `--scope user` makes Browser MCP available in every project instead of just the current directory; drop it if you only want it here.

Prefer to edit the config by hand? Add this to `~/.claude.json`:

```json
{
  "mcpServers": {
    "browser-mcp": {
      "command": "npx",
      "args": ["@agent360/browser-mcp@latest"]
    }
  }
}
```

The `@latest` matters: it is what makes the server update itself on every run.

If you want the extension files on disk too (for the [unpacked install](#unpacked-install-developer-mode)), run:

```bash
npx @agent360/browser-mcp install
```

It copies the extension to `~/.browser-mcp/extension/` and prints the path - copy it, you'll need it for the unpacked install. It also registers the server with Claude Code (it runs the same `claude mcp add` for you), Codex, VS Code and Cursor if it finds them, and from 1.37 also with the ChatGPT desktop app (without `codex` on the PATH, only when the folder `$CODEX_HOME` or `~/.codex` exists) and Claude Desktop, so Step 2 may already be done; run it again and it says "Already registered" instead of adding a second entry.

### Step 3 - Restart Claude Code

Restart Claude Code so it picks up the new MCP server. The extension stays quiet until your agent first uses the browser; then a green badge with the number of connected agents appears on its icon (if your agent gives you a one-time code, it shows PAIR until you have pasted it and pressed Pair). 51 browser tools are now available in any Claude Code conversation.

### Verify it's working

Paste this to Claude Code:

> Open example.com and take a screenshot.

If you get an image back instead of *"I don't have browser access"*, both halves are talking to each other. That is the whole test. If a one-time code comes back instead, paste it in the extension, press **Pair**, then say it again.

### Now what - things to actually say

Nothing happens until you ask, and the hardest part of a new tool is knowing what to ask for. Start with these:

> Open Gmail and tell me who sent my last 3 emails.

The one that shows the difference - it works because it is *your* browser, already signed in. A fresh headless browser would hit a login wall here.

> Go to my analytics dashboard, pull this month's numbers, and put them in a table.

A dashboard you are signed into in this Chrome. No API key, no export, no integration to build first.

Where a prompt says example.com, put your own site.

> Fill in the signup form at example.com/signup with my details. Stop and ask me before anything sensitive.

You stay in the loop - the agent can pause and ask you before passwords, payment details, or anything it should not decide alone.

> Log me in at app.example.com. If it emails a code, open Gmail, read the code and continue.

The move that needs no email-API setup: it opens your Gmail, reads the one-time code and finishes the sign-in.

> Walk through my app's signup flow as a real user and tell me where it breaks.

End-to-end QA of your own product, in the same browser your users have.

The pattern: **many of the browser tasks you would do yourself, on sites you are already signed into.** It is strongest where there is no API - internal dashboards, admin panels, portals, LinkedIn. [More examples](https://browsermcp.dev/#try).

---

## Alternative installs

### No npm? Manual zip download

1. Download the extension zip from the [latest GitHub release](https://github.com/agent360dev/browser-mcp/releases/latest)
2. Unzip it anywhere (e.g. `~/Downloads/browser-mcp-extension/`)
3. Follow the [unpacked install](#unpacked-install-developer-mode), but select the unzipped folder instead of `~/.browser-mcp/extension/`
4. Wire up Claude Code manually - add this to `~/.claude.json`:

```json
{
  "mcpServers": {
    "browser-mcp": {
      "command": "npx",
      "args": ["@agent360/browser-mcp@latest"]
    }
  }
}
```

Or skip the manual JSON entirely and let Claude Code write it:

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

### Unpacked install (Developer mode)

Instead of the store in Step 1. Chrome doesn't let extensions install themselves from npm, so this is manual. First get the extension files onto disk:

```bash
npx @agent360/browser-mcp install
```

This copies the extension to `~/.browser-mcp/extension/` and prints the path - copy it. Then load it in Chrome:

1. Open Chrome and go to `chrome://extensions`
2. Toggle **Developer mode** ON (top right)
3. Click **Load unpacked** (top left, next to "Pack extension")
4. Navigate to `~/.browser-mcp/extension/` and select it
   - **Mac:** in the file picker, press `Cmd+Shift+G`, paste `~/.browser-mcp/extension/`, hit Enter
   - **Windows:** paste `%USERPROFILE%\.browser-mcp\extension\` into the address bar
   - **Linux:** type `~/.browser-mcp/extension/` into the path field

### As a Claude Code plugin

**This replaces Step 2, not Step 1** - the plugin starts the server, and the extension still comes from Step 1 or the [unpacked install](#unpacked-install-developer-mode).

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

Run both lines inside Claude Code, then restart it. The plugin starts the same server with `npx @agent360/browser-mcp@latest`.

---

## What your agent can do

### The 2FA killer move

This is the reason people install Browser MCP: Claude Code hits a login wall, needs a verification code, and - because it's driving your actual logged-in Chrome rather than a fresh headless session - it can open your Gmail, read the code, and finish the sign-in itself. There is no email API to set up and no "read my 2FA code" endpoint to call. It works because Browser MCP isn't simulating a browser, it's operating yours: your cookies, your sessions, your already-passed 2FA challenges.

The same real-session advantage is why it can work on 2FA-gated and login-gated sites where headless tools get blocked - it is not a fresh anonymous session, it is yours. A CAPTCHA can still stop it: `browser_solve_captcha` detects it and can try a reCAPTCHA checkbox, and `browser_ask_user` asks you to solve what is left. (We do not build detection-evasion; see when-not-to-use.)

### 51 tools

| Category | Tools |
|---|---|
| **Navigation & content** | `browser_navigate`, `browser_get_page_content`, `browser_snapshot` (from 1.37: the page's elements with a selector for each), `browser_screenshot`, `browser_execute_script`, `browser_extract_list` |
| **Interaction** | `browser_click`, `browser_double_click`, `browser_right_click`, `browser_click_xy`, `browser_fill`, `browser_press_key`, `browser_scroll`, `browser_wait`, `browser_hover`, `browser_select_option`, `browser_set_combobox`, `browser_set_date`, `browser_dismiss_overlays`, `browser_handle_dialog`, `browser_batch` |
| **Tabs & frames** | `browser_list_tabs`, `browser_switch_tab`, `browser_close_tab`, `browser_get_new_tab`, `browser_set_group_label`, `browser_list_frames`, `browser_select_frame` |
| **Data & network** | `browser_get_cookies`, `browser_set_cookies`, `browser_get_local_storage`, `browser_set_local_storage`, `browser_fetch`, `browser_wait_for_network`, `browser_network`, `browser_pdf`, `browser_recording`, `browser_download` (from 1.37: saves a file the page offers into the working directory), `browser_emulate`, `browser_extract_token`, `browser_console_logs`, `browser_upload_file`, `browser_drop_file` |
| **CAPTCHA assistance** | `browser_solve_captcha` - detects reCAPTCHA v2/v3, hCaptcha, Turnstile and FunCaptcha; the agent can try the reCAPTCHA checkbox, click reCAPTCHA grid cells it chooses, or ask you to solve it with `browser_ask_user`, one step per call. No third-party solving service |
| **Human-in-the-loop** | `browser_ask_user` - a card you can drag aside while you log in or solve a CAPTCHA, or a dialog with fields for other answers, right inside the page · `browser_fill_secret` - from 1.37, for a password or a 2FA code: you type it in the extension's popup and the extension fills the field, so the agent never sees it · `browser_secret_to_keychain` - from 1.37, macOS: a key that a page shows goes into your keychain after you press Save in the extension's popup, and the agent is told that it was saved, never the value |
| **Meta & recovery** | `browser_about` - version and links to report a bug or wish · `browser_provide_feedback` - checks the install and drafts an issue · `browser_reattach_debugger` - recovery when actions start timing out |
| **Parallel agents** | `browser_partition` - from 1.33, gives a parallel agent its own tab group and active tab; every tool then takes `partition` |

Full source: [github.com/agent360dev/browser-mcp](https://github.com/agent360dev/browser-mcp).

### How this differs from Playwright MCP

| | Browser MCP | Playwright MCP |
|---|---|---|
| Browser | Your real Chrome, always | Its own browser by default. Your real Chrome too, via their Chrome extension or `--cdp-endpoint`. |
| Logins/cookies | Your existing session | A persistent profile keeps logins between runs, or your own session via their extension or `--cdp-endpoint` |
| 2FA code or CAPTCHA | `browser_fill_secret` has you type the code in the extension's popup mid-run; a CAPTCHA the agent cannot clear, `browser_ask_user` asks you to solve | Reachable in extension mode or over `--cdp-endpoint`, but nothing can ask you for a code |
| Human-in-the-loop | `browser_ask_user` pauses, asks you, and continues in the same tab; `browser_fill_secret` takes a code or password you type in the extension's popup | 72 tools (counted 22 December 2026), with no tool that asks you a question mid-task and takes your answer; `browser_annotate` (opt-in, `--caps=devtools`) waits for you to mark up the page, but asks nothing (checked 22 December 2026) |
| Several agents at once | 20 concurrent, color-coded tab groups | Also supported via their extension: one tab group per connected client |
| Provider shortcuts | 9 known providers (Stripe, HubSpot, Slack, Shopify, Pipedrive, Calendly, Mailchimp, Google, LinkedIn); any other through browser_navigate and reading the page | None |
| Install | `npx @agent360/browser-mcp install` | `npx @playwright/mcp` |


> **Corrected 2026-09-19.** Four rows in this table used to say Playwright MCP was headless, made
> you log in every time, was frequently blocked on 2FA sites, and could only run one session. All
> four were wrong: Microsoft ships a Chrome extension that uses your own logged-in browser, and
> their own README documents several clients connected at once, each with its own coloured tab
> group. We had corrected this in the main README on 2026-09-07 and did not carry the fix across
> to these pages. The row that survives is human-in-the-loop, and it is measured, not assumed.

### Running more than one Claude Code conversation at once

Each conversation gets its own MCP server, which takes its own port (9876-9895) once it first uses the browser, and the extension keeps every session's tabs in a separate color-coded Chrome tab group - one conversation can't see or click another's tabs. Idle sessions auto-exit after 4 hours without commands; from 1.35, `BROWSER_MCP_IDLE_TIMEOUT_HOURS` sets a longer limit, or `0` turns the idle exit off.

---

## FAQ

**How do I add an MCP server to Claude Code?**
Run `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest`. That is Claude Code's built-in command for registering an MCP server, so no manual JSON is required. Restart Claude Code afterward so it picks up the new server.

**What is Browser MCP?**
An MCP (Model Context Protocol) server that gives Claude Code - or any MCP client that can run local stdio servers, including Cursor and VS Code agent mode - control of your actual, already-logged-in Chrome: your cookies, your sessions, your 2FA. 51 tools, MIT-licensed, runs on your own machine.

**Is it free?**
Yes. MIT license, no account, no paid tier.

**Does it only work with Claude Code, or also Cursor / VS Code?**
Any MCP client that can run local stdio servers. `npx @agent360/browser-mcp install` registers the server with Claude Code, Codex, VS Code and Cursor if it finds them, and from 1.37 also with the ChatGPT desktop app (without `codex` on the PATH, only when the folder `$CODEX_HOME` or `~/.codex` exists) and Claude Desktop. For another client, add the server in its own MCP settings. Clients that read the common `mcpServers` format take this block; others use their own format (VS Code, for one, uses the root key `servers`; see the [VS Code guide](/docs/install-vscode/)), so follow the client's own MCP guide:
```json
{"mcpServers": {"browser-mcp": {"command": "npx", "args": ["@agent360/browser-mcp@latest"]}}}
```

**Why do I have to load the extension manually instead of it just installing?**
Chrome blocks extensions from self-installing from npm or any script - that's a Chrome security boundary, not a Browser MCP limitation. Loading unpacked once, or installing from the Chrome Web Store, are the only two ways in.

**Does my browsing data leave my machine?**
Not to us. The MCP server runs locally over stdio, talks to the extension over a local WebSocket, and the extension talks to Chrome through Chrome's own APIs. What your agent reads goes to your AI client and on to its model provider, like anything else you show it - there is no Agent360 server.

**How do I update it?**
The MCP server updates itself - every Claude Code session runs `npx @agent360/browser-mcp@latest` (note the `@latest` in your config), so there's nothing to do. Installed it [as a Claude Code plugin](#as-a-claude-code-plugin)? The plugin runs `@latest` too. For a Chrome Web Store install, Chrome downloads approved updates; a running version 1.34 or newer activates them when idle. For an unpacked install in `~/.browser-mcp/extension/`, starting a newer npm package copies newer extension files and requests a reload on a usable connection. For a manual zip or another folder, put the new files in the folder Chrome actually loads, then click **↻ reload** on `chrome://extensions`. [Update conditions and manual steps](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated).

**Chrome extension says "not connected" - what do I check?**
First: did you register the MCP server, not just install the extension? If you got the extension from the Chrome Web Store and never added the server to your MCP config, that is the whole problem - the extension has nothing to connect to. Run `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` and restart Claude Code. If the server *is* configured, confirm the extension is loaded under `chrome://extensions`, click the extension icon → "Reconnect," and give it 2-3 seconds - it scans ports 9876-9895 for the running server. Still stuck: [troubleshooting](/docs/troubleshooting).

**Is this the same as browsermcp.io?**
No - different project, same underlying idea (MCP + your real Chrome), separate codebase. If you found this page searching generically for "browser mcp," make sure you're grabbing the one you meant: this one is `@agent360/browser-mcp` on npm, `github.com/agent360dev/browser-mcp` on GitHub.

**Can I run it across multiple Claude Code conversations at once?**
Yes - up to 20 concurrent sessions, each on its own port with its own color-coded Chrome tab group, so sessions can't see or control each other's tabs.