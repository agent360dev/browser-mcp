---
path: /faq
canonical: https://browsermcp.dev/faq/
seo_title: "Browser MCP FAQ: signed-in Chrome, 2FA, and not connected"
meta_description: "How Browser MCP by Agent360 uses your signed-in Chrome: not connected, 2FA, Playwright MCP, browsermcp.io, background tabs, and what data it sends."
faq_headings: h2
---

# Browser MCP FAQ

**Short answer:** Browser MCP is maintained by Agent360 (`@agent360/browser-mcp` on [npm](https://www.npmjs.com/package/@agent360/browser-mcp) and [GitHub](https://github.com/agent360dev/browser-mcp)). It is a different project from browsermcp.io. It drives the Chrome you are already signed into, and it can stop and ask you.

```
You:     Open example.com and take a screenshot.

Claude:  [browser_navigate, then browser_screenshot]
         <image>
```

An image back means both halves are talking. If you get a one-time code instead, paste it in the extension, press Pair, then say it again.

## How do I let Claude Code use my real, signed-in Chrome? {#claude-code}

Install the extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl), then run `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` and restart Claude Code. Restarting starts the server. The server opens a port only on the first browser call, so the extension shows no badge until then. Say "Open example.com and take a screenshot." An image back means both halves are talking. From 1.35.1 the two pair by themselves on the same computer. If the agent gives you a one-time code instead, the badge shows PAIR: open the popup, paste the code within 10 minutes, press Pair, then say it again. With an extension older than 1.35, the call may still work, with a warning, until Chrome has updated it.

## Why does Browser MCP say "Not connected"? {#not-connected}

The popup says "Not connected - nothing on ports 9876-9895 yet" when nothing is listening. The extension does nothing on its own. Register the server with your client and restart the client, which starts the server process. That process opens a port in 9876-9895 on the first browser call, and the extension scans that range every 2 seconds. A green badge with the number of connected agents appears on that call (if it takes a one-time code, the badge shows PAIR until you have pasted it and pressed Pair; once paired, the number counts only connections that have proved the shared key). The icon itself never changes colour. While no client is running, the server has exited, and the popup stays on Not connected. If Chrome itself is closed, a call fails with "Chrome extension not connected after 5 retries"; on macOS you can switch on `BROWSER_MCP_START_CHROME=1` (with `BROWSER_MCP_CHROME_PROFILE_DIR` set to the profile folder, for example `Profile 1`) and the server then starts Chrome once when a call finds it closed. It is off by default, and it never starts anything while Chrome is running. It does not start Chrome while `BROWSER_MCP_PROFILE` is set.

## Can my agent handle a 2FA code or a CAPTCHA? {#2fa}

`browser_ask_user` asks you in the tab: a card you can drag aside while you log in or solve a CAPTCHA, or a dialog with fields for other answers. It makes that tab active and restores a minimized window, and it does not bring Chrome in front of other apps. When you answer, the agent carries on in the same Chrome. The page can see what you type, so the agent does not use it for a password or a code: `browser_fill_secret` is for those, and the value never reaches the agent. On Chrome's error page or about:blank it fails at once and shows nothing. `browser_solve_captcha` takes one action per call. `click_checkbox` tries the reCAPTCHA checkbox. `click_grid` clicks the reCAPTCHA cells the agent chooses, after a screenshot, because the tool returns no image. `ask_human` returns the message to show with `browser_ask_user` and shows nothing itself. A visible hCaptcha, Turnstile or FunCaptcha is reported. An invisible reCAPTCHA, hCaptcha or Turnstile has nothing to click and is reported as invisible.

## Browser MCP vs Playwright MCP? {#vs-playwright}

Playwright MCP launches its own browser with a persistent profile by default, and can use your signed-in Chrome or Edge through its extension (`--extension`), or with `--cdp-endpoint` and remote debugging turned on in Chrome. Browser MCP only drives the Chrome you are already signed into. The Playwright MCP README lists 72 documented tools (counted 22 December 2026) and no tool that asks you a question mid-task and takes your answer. `browser_annotate` (opt-in, `--caps=devtools`) waits for you to mark up the page and asks nothing (checked 22 December 2026). `browser_ask_user` does ask, then carries on in the same tab. For a reproducible browser in CI or headless, use Playwright MCP. The longer comparison is [Playwright MCP vs Browser MCP](/compare/playwright-mcp).

## Is this the same as browsermcp.io? {#browsermcp-io}

No. They are two different, unaffiliated projects with similar names. This one is Browser MCP by Agent360: `@agent360/browser-mcp`. browsermcp.io is `@browsermcp/mcp`. How to tell a config apart is on [Browser MCP vs browsermcp.io](/compare/browsermcp-io).

## Can several agents share one Chrome? {#shared-chrome}

Yes. Up to 20 at once, on ports 9876-9895, each in its own colour-coded tab group, and a session only acts on its own tabs. From 1.35 the popup button Stop all agents makes every agent's browser call in this Chrome profile answer `paused-by-user`, and nothing new is sent to the browser, until you click Resume agents. A session's tabs close when its connection ends. `BROWSER_MCP_KEEP_TABS=1` keeps them so the same client can pick them up on its next start (off by default). On Windows through npx the client cannot be found, so `1` stays off for that server and it says so; from 1.38 a name of your choice (`BROWSER_MCP_KEEP_TABS=lmstudio`) keeps the tabs under that name, on every system and also through npx on Windows.

## Does it work in Cursor, VS Code, Codex or Windsurf? {#clients}

Yes. Any MCP client that runs local servers can use it, including Cursor, VS Code, Codex and Windsurf. Same server, that client's own config. The guides are [Claude Code](/docs/install-claude-code), [Cursor](/docs/install-cursor), [VS Code](/docs/install-vscode), [Codex](/docs/install-codex) and [Windsurf](/docs/install-windsurf).

## Does it work in a background tab? {#background-tab}

In a tab you are not looking at, the agent can navigate, read, screenshot, run scripts, click, fill a field it finds by CSS selector and, from 1.38, choose in a combobox it finds the same way. A screenshot of a covered window answers `window-covered` and does not raise Chrome. Chrome does not deliver mouse and keyboard events to a tab that is not the visible one in its window, so key presses, hover, double-click, right-click, coordinate clicks, and filling a field found by its text fail with an error that says so, instead of reporting success. A background click that falls back to a script click can answer `maybe_landed`: it was sent, and whether it worked is not confirmed, so the page should be checked before clicking again. `browser_switch_tab` makes the tab the active one in its window. Since 1.30.2 that does not bring Chrome in front of other apps unless the call passes `bring_to_front: true`, which the tools tell the agent to use only after asking you.

## What data does it send? {#data}

Nothing is sent to Agent360: no account, no telemetry, no analytics in the extension or the server. What a tool reads goes to the MCP client you configured, and from there to the model provider that client uses. The bridge between the extension and the server runs on localhost. The server reaches the network only for the npm version check, and only when `BROWSER_MCP_CHECK_NPM=1` is set (off by default). From 1.35 the two halves prove a shared key kept on the machine in `~/.browser-mcp/pairing`. A program you already run can read that key. The full policy is on the [privacy page](/privacy.html).

## How do I stop every agent? {#stop-all}

From 1.35 the extension popup has one button, Stop all agents. While it is set, every agent's browser call in this Chrome profile answers `paused-by-user` and nothing is sent to the browser: no navigation, no click, no script, no screenshot. A step that was already running may still finish. A long list read stops at its next round, and an armed dialog answer, a running network capture and a waiting question to you are ended. The toolbar badge shows II. Only you end it, with Resume agents. It holds across a restart of the extension.

## Can it save a page as a PDF or see network requests? {#pdf-and-network}

From 1.35, `browser_pdf` saves the current tab as a PDF, the same way as Chrome's Save as PDF, without the print dialog and without bringing Chrome forward. There are no headers or footers, backgrounds are printed, and the file must stay inside the working directory (an existing file is replaced only with `overwrite: true`). `browser_network` captures the active tab's requests (it keeps the newest 500) and can return redacted response bodies for up to five of them. Request bodies are not captured. Both need extension 1.35 or newer. The full list is on the [tools page](/docs/tools).
