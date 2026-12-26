---
path: /compare/playwright-mcp/
seo_title: "Playwright MCP vs Browser MCP: your logged-in Chrome"
meta_description: "Playwright MCP or Browser MCP? Both can use your signed-in Chrome. Playwright wins CI and headless; Browser MCP can stop and ask you for a 2FA code."
canonical: https://browsermcp.dev/compare/playwright-mcp/
---

# Playwright MCP vs Browser MCP: when you need your logged-in Chrome

**Short answer:** if you need a reproducible browser for tests, CI or headless runs, use Playwright MCP. It is the default for good reasons. If your agent has to work in the Chrome you are already signed into, both can now do it. Playwright MCP does it through its opt-in extension mode or a CDP attach, and Browser MCP does nothing else. What is left to choose between is smaller than it used to be: Browser MCP has a tool that stops mid-task and asks you for a 2FA code, a CAPTCHA or a choice, then carries on in the same tab. Playwright MCP's documented tools include no tool like that.

*Browser MCP is maintained by Agent360. We wrote this page, so weigh it accordingly. Every claim about Playwright MCP links to their own docs below.*

```
You: Ask me for the 2FA code, then continue in this tab.
Agent: [browser_fill_secret] The login needs the 2FA code. Type it in the Browser MCP popup (the icon shows KEY) and press Fill; I will carry on in the same tab.
```

## Can Playwright MCP use my real, logged-in Chrome?

Yes. This used to be the main reason to pick us, and it is not any more.

Playwright MCP has three ways to handle the browser profile (from their README, "User profile"):

- **Persistent profile (default).** It launches its own browser with a dedicated profile stored under `ms-playwright-mcp/mcp-{channel}-{workspace-hash}`. Logins you make there are kept between sessions, but it starts without your everyday Chrome's logins.
- **Isolated (`--isolated`).** The profile is kept in memory and lost when the browser closes. You can load cookies and local storage from a file with `--storage-state`.
- **Browser extension (`--extension`).** The "Playwright Extension" from the Chrome Web Store connects to your existing Chrome or Edge, "and leverage[s] your logged-in sessions and browser state". It connects to the `Default` profile, or another one through `--profile-dir-name`.

In extension mode, their extension README describes several clients connected at once. Each client gets its own tab group, named and coloured per session (`--session-name`, `--session-color`), and a client can only reach the tabs it owns. You approve each connection on a page the extension opens, unless you put the extension's `PLAYWRIGHT_MCP_EXTENSION_TOKEN` in the server config. `--background` keeps the browser window from jumping to the front.

## The comparison (checked 26 December 2026)

| | Playwright MCP (`@playwright/mcp`) | Browser MCP by Agent360 (`@agent360/browser-mcp`) |
|---|---|---|
| Which browser | Its own launched browser by default (persistent or `--isolated` profile). Your Chrome or Edge with `--extension` and the Playwright Extension | Your real Chrome, through its extension. That is the only mode |
| Your existing logins | In extension mode, or with `--cdp-endpoint` and remote debugging turned on in your Chrome. The default profile starts without them and keeps whatever you log into there | Always: it is the Chrome you are signed into |
| Browser engines | `chrome`, `firefox`, `webkit`, `msedge` (`--browser`). The extension mode supports Edge and Chrome only | Chrome |
| Headless / CI | Yes: `--headless`, isolated profiles, a Docker image (headless Chromium only) | No. It drives your desktop Chrome |
| Asks you mid-task (a CAPTCHA, a choice) | No such tool among the 72 tools documented in the Playwright README (counted 22 December 2026). The closest is `browser_annotate` (opt-in, `--caps=devtools`), which waits for you to draw annotations on the page | `browser_ask_user` shows a card or a dialog on your screen, waits for you, then carries on. `browser_solve_captcha` tries the reCAPTCHA checkbox and hands the rest to you |
| Several agents in one browser | In extension mode: several clients, one tab group each, and a tab belongs to one client at a time. With launched browsers, clients in the same workspace need `--isolated` or their own `--user-data-dir`; different projects get separate profiles automatically | 20 at once by default, each in its own colour-coded tab group, and a session sees only its own tabs. The port range can be widened |
| Several Chrome profiles | One profile per server (`--profile-dir-name`) | A profile per client, named in the extension popup (`BROWSER_MCP_PROFILE`) |
| Tool surface | 25 core tools, plus 47 more behind `--caps` (vision, pdf, network, storage, devtools, testing, config) | Separately named `browser_*` tools, listed at [browsermcp.dev/docs/tools](https://browsermcp.dev/docs/tools/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth) |
| Extras for testing | Code generation (TypeScript, Python, Java, C#), tracing, video, test assertions, storage-state files | Not a testing tool |
| Transport | stdio, or HTTP with `--port` (also a standalone server) | stdio, local only |
| Security stance | Their README: "Playwright MCP is **not** a security boundary" | Local only. Released in 1.35.0 (10 Dec 2026): the extension is paired with the server |
| License | Apache-2.0 | MIT |
| GitHub stars (GitHub API, measured 22 December 2026) | 41,338 | 73 |
| Install | `npx @playwright/mcp@latest`, plus the Playwright Extension and `--extension` for your own Chrome | The Chrome extension, plus `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` |

## When to pick Playwright MCP instead

Honestly, in most cases.

- **Tests, CI and anything that has to be reproducible.** Headless runs, isolated profiles, a Docker image, Firefox and WebKit, code generation, tracing and assertions. Browser MCP has none of these, and it is not trying to.
- **You want the logged-in Chrome *and* the Playwright ecosystem.** The extension mode gives you your own sessions, per-client tab groups and Playwright's tool set in one package, backed by Microsoft and a far larger community (41,338 GitHub stars against our 73, GitHub API, measured 22 December 2026).
- **Your agent runs on another machine or in a container.** HTTP transport and a Docker image are documented. Browser MCP is built around the Chrome on your desk.
- **You use a coding agent and care about tokens.** Playwright's own README points coding agents to [Playwright CLI with skills](https://github.com/microsoft/playwright-cli) as more token-efficient than MCP. That is worth a look too.

## When Browser MCP is the better fit

- **The task hits a step only you can do.** A CAPTCHA, "which of these three accounts did you mean?". `browser_ask_user` stops, asks you on your own screen and continues in the same signed-in tab, so the run doesn't fail or need a restart. A 2FA code is `browser_fill_secret` (from 1.37): you type it in the extension's popup, and the agent never sees it.
- **You only ever want your own Chrome.** There is no launched-browser mode to switch out of, and no per-connection approval page or token to set up for each client.
- **Several agents and several Chrome profiles at once.** Up to 20 sessions by default, each in its own tab group, and each client can be pointed at a named Chrome profile.
- **No account, no telemetry.** There is no server of ours between you and the page. What a tool reads goes only to the MCP client you configured ([privacy](https://browsermcp.dev/privacy?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth)).

## Other tools that attach to your Chrome

Three more tools reach the Chrome you are signed into. All figures here were measured 22 December 2026:

- **Browser Harness** (MIT, 19,565 GitHub stars, measured 22 December 2026): no extension; it attaches over the DevTools Protocol after you tick remote debugging in `chrome://inspect`. Latest release `v0.1.16`, 7 December 2026.
- **agent-browser** (Apache-2.0, 56,695 GitHub stars and 2,908,712 npm downloads for 15-21 December 2026, measured 22 December 2026): a command-line tool with its own Chrome for Testing by default; `--auto-connect` or `--cdp` attaches to a running Chrome. Latest release `0.45.1`, 15 December 2026.
- **Claude in Chrome** (Anthropic, measured 22 December 2026): an extension for the Chrome you are signed into, available on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code (Anthropic's support page).

The sources and exact quotes are on the [all-servers comparison](/compare/browser-automation-mcp-servers/).

Try it: [Add Browser MCP to Chrome](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), then follow the [Claude Code guide](https://browsermcp.dev/docs/install-claude-code/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth) (or [Cursor](https://browsermcp.dev/docs/install-cursor/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), [VS Code](https://browsermcp.dev/docs/install-vscode/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), [Codex](https://browsermcp.dev/docs/install-codex/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth)). Source: [github.com/agent360dev/browser-mcp](https://github.com/agent360dev/browser-mcp).

## FAQ

### Does Playwright MCP use my logged-in Chrome?
Yes, in two opt-in ways. By default it launches its own browser with a dedicated profile. With the Playwright Extension and `--extension`, or with `--cdp-endpoint` and remote debugging turned on in Chrome, it connects to your running browser and uses your logged-in sessions.

### Can Playwright MCP ask me for a 2FA code mid-task?
Its README documents no tool that pauses and takes a typed answer from you (72 tools, counted 22 December 2026). `browser_annotate` (opt-in, `--caps=devtools`) waits for you to draw annotations on the page. Browser MCP's `browser_ask_user` asks you on your screen and continues in the same tab, and `browser_fill_secret` takes a code you type in the extension's popup without the agent seeing it.

### Which one should I use for CI or headless testing?
Playwright MCP. It supports headless runs, isolated profiles, a Docker image, several browser engines, tracing and code generation. Browser MCP drives your own desktop Chrome and is not built for CI.

### Can I run several agents in the same Chrome?
With both. Playwright MCP's extension mode gives each connected client its own tab group (checked 26 December 2026). Browser MCP runs up to 20 sessions at once by default, each in its own colour-coded tab group.

### Who makes Browser MCP?
Browser MCP is maintained by Agent360. It is open source under the MIT license at github.com/agent360dev/browser-mcp, and it is not affiliated with Microsoft or Playwright.

## Sources (fetched and measured 22 December 2026)

- Playwright MCP README (options table, "User profile", "Security", tool list; 72 `browser_*` tools counted in the published 0.0.88 package on 22 December 2026): https://github.com/microsoft/playwright-mcp/blob/main/README.md
- Playwright Extension README (tab ownership, tab groups, connection approval and token, `--background`, `--profile-dir-name`): https://github.com/microsoft/playwright/blob/main/packages/extension/README.md
- Published package check, measured 22 December 2026: the `@playwright/mcp` 0.0.88 README on npm (published 17 December 2026, `latest`) lists `--extension`, `--session-name`, `--session-color`, `--background`, `--no-tab-group` and `--profile-dir-name`: https://www.npmjs.com/package/@playwright/mcp. The Playwright Extension listing in the Chrome Web Store shows version 0.7.0: https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm
- Playwright Extension in the Chrome Web Store (as linked from that README): https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm
- Playwright CLI (linked from the Playwright MCP README): https://github.com/microsoft/playwright-cli
- Star counts and licenses: GitHub API, https://api.github.com/repos/microsoft/playwright-mcp and https://api.github.com/repos/agent360dev/browser-mcp
- Browser MCP README on main (1.35.1): https://github.com/agent360dev/browser-mcp/blob/main/README.md
