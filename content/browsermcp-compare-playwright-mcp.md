---
path: /compare/playwright-mcp/
seo_title: "Playwright MCP vs Browser MCP: your logged-in Chrome"
meta_description: "Playwright MCP or Browser MCP? Both can use your signed-in Chrome. Playwright wins CI and headless; Browser MCP can stop and ask you for a 2FA code."
canonical: https://browsermcp.dev/compare/playwright-mcp/
---

# Playwright MCP vs Browser MCP: when you need your logged-in Chrome

**Short answer:** if you need a reproducible browser for tests, CI or headless runs, use Playwright MCP. It is the default for good reasons. If your agent has to work in the Chrome you are already signed into, both can now do it. Playwright MCP does it through its opt-in extension mode, and Browser MCP does nothing else. What is left to choose between is smaller than it used to be: Browser MCP has a tool that stops mid-task and asks you for a 2FA code, a CAPTCHA or a choice, then carries on in the same tab. Playwright MCP's documented tools include no tool like that.

*Browser MCP is maintained by Agent360. We wrote this page, so weigh it accordingly. Every claim about Playwright MCP links to their own docs below.*

```
You: Ask me for the 2FA code, then continue in this tab.
Agent: [browser_ask_user] What is the code? I will carry on in the same tab when you answer.
```

## Can Playwright MCP use my real, logged-in Chrome?

Yes. This used to be the main reason to pick us, and it is not any more.

Playwright MCP has three ways to handle the browser profile (from their README, "User profile"):

- **Persistent profile (default).** It launches its own browser with a dedicated profile stored under `ms-playwright/mcp-{channel}-{workspace-hash}`. Logins you make there are kept between sessions, but it starts without your everyday Chrome's logins.
- **Isolated (`--isolated`).** The profile is kept in memory and lost when the browser closes. You can load cookies and local storage from a file with `--storage-state`.
- **Browser extension (`--extension`).** The "Playwright Extension" from the Chrome Web Store connects to your existing Chrome or Edge, "and leverage[s] your logged-in sessions and browser state". It connects to the `Default` profile, or another one through `--profile-dir-name`.

In extension mode, their extension README describes several clients connected at once. Each client gets its own tab group, named and coloured per session (`--session-name`, `--session-color`), and a client can only reach the tabs it owns. You approve each connection on a page the extension opens, unless you put the extension's `PLAYWRIGHT_MCP_EXTENSION_TOKEN` in the server config. `--background` keeps the browser window from jumping to the front.

## The comparison

| | Playwright MCP (`@playwright/mcp`) | Browser MCP by Agent360 (`@agent360/browser-mcp`) |
|---|---|---|
| Which browser | Its own launched browser by default (persistent or `--isolated` profile). Your Chrome or Edge with `--extension` and the Playwright Extension | Your real Chrome, through its extension. That is the only mode |
| Your existing logins | Only in extension mode. The default profile starts without them and keeps whatever you log into there | Always: it is the Chrome you are signed into |
| Browser engines | `chrome`, `firefox`, `webkit`, `msedge` (`--browser`). The extension mode supports Edge and Chrome only | Chrome |
| Headless / CI | Yes: `--headless`, isolated profiles, a Docker image (headless Chromium only) | No. It drives your desktop Chrome |
| Asks you mid-task (2FA code, CAPTCHA, a choice) | No such tool among the 72 tools documented in the Playwright README (counted 2026-12-10). The closest is `browser_annotate` (opt-in, `--caps=devtools`), which waits for you to draw annotations on the page | `browser_ask_user` shows a card or a dialog on your screen, waits for you, then carries on. `browser_solve_captcha` tries the reCAPTCHA checkbox and hands the rest to you |
| Several agents in one browser | In extension mode: several clients, one tab group each, and a tab belongs to one client at a time. With launched browsers, each parallel client needs `--isolated` or its own `--user-data-dir` | 20 at once by default, each in its own colour-coded tab group, and a session sees only its own tabs. The port range can be widened |
| Several Chrome profiles | One profile per server (`--profile-dir-name`) | A profile per client, named in the extension popup (`BROWSER_MCP_PROFILE`) |
| Tool surface | 25 core tools, plus 47 more behind `--caps` (vision, pdf, network, storage, devtools, testing, config) | Separately named `browser_*` tools, listed at [browsermcp.dev/docs/tools](https://browsermcp.dev/docs/tools/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth) |
| Extras for testing | Code generation (TypeScript, Python, Java, C#), tracing, video, test assertions, storage-state files | Not a testing tool |
| Transport | stdio, or HTTP with `--port` (also a standalone server) | stdio, local only |
| Security stance | Their README: "Playwright MCP is **not** a security boundary" | Local only. Released in 1.35.0 (10 Dec 2026): the extension pairs with the server through a one-time code |
| License | Apache-2.0 | MIT |
| GitHub stars (GitHub API, 2026-12-10) | 40,862 | 70 |
| Install | `npx @playwright/mcp@latest`, plus the Playwright Extension and `--extension` for your own Chrome | The Chrome extension, plus `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` |

## When to pick Playwright MCP instead

Honestly, in most cases.

- **Tests, CI and anything that has to be reproducible.** Headless runs, isolated profiles, a Docker image, Firefox and WebKit, code generation, tracing and assertions. Browser MCP has none of these, and it is not trying to.
- **You want the logged-in Chrome *and* the Playwright ecosystem.** The extension mode gives you your own sessions, per-client tab groups and Playwright's tool set in one package, backed by Microsoft and a far larger community (40,862 GitHub stars against our 70).
- **Your agent runs on another machine or in a container.** HTTP transport and a Docker image are documented. Browser MCP is built around the Chrome on your desk.
- **You use a coding agent and care about tokens.** Playwright's own README points coding agents to [Playwright CLI with skills](https://github.com/microsoft/playwright-cli) as more token-efficient than MCP. That is worth a look too.

## When Browser MCP is the better fit

- **The task hits a step only you can do.** A 2FA code, a CAPTCHA, "which of these three accounts did you mean?". `browser_ask_user` stops, asks you on your own screen and continues in the same signed-in tab, so the run doesn't fail or need a restart.
- **You only ever want your own Chrome.** There is no launched-browser mode to switch out of, and no per-connection approval page or token to set up for each client.
- **Several agents and several Chrome profiles at once.** Up to 20 sessions by default, each in its own tab group, and each client can be pointed at a named Chrome profile.
- **No account, no telemetry.** There is no server of ours between you and the page. What a tool reads goes only to the MCP client you configured ([privacy](https://browsermcp.dev/privacy?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth)).

Try it: [Add Browser MCP to Chrome](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), then follow the [Claude Code guide](https://browsermcp.dev/docs/install-claude-code/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth) (or [Cursor](https://browsermcp.dev/docs/install-cursor/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), [VS Code](https://browsermcp.dev/docs/install-vscode/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth), [Codex](https://browsermcp.dev/docs/install-codex/?utm_source=browsermcp.dev&utm_medium=compare-playwright-mcp&utm_campaign=growth)). Source: [github.com/agent360dev/browser-mcp](https://github.com/agent360dev/browser-mcp).

The Chrome Web Store update to 1.35 is rolling out; until the listing shows 1.35, install the extension from the [GitHub release zip](https://github.com/agent360dev/browser-mcp/releases/tag/v1.35.0).

## FAQ

### Does Playwright MCP use my logged-in Chrome?
Only in extension mode. By default it launches its own browser with a dedicated profile. With the Playwright Extension installed and `--extension` passed to the server, it connects to your existing Chrome or Edge and uses your logged-in sessions.

### Can Playwright MCP ask me for a 2FA code mid-task?
Its README documents no tool that pauses and takes a typed answer from you (72 tools, counted 2026-12-10). `browser_annotate` (opt-in, `--caps=devtools`) waits for you to draw annotations on the page. Browser MCP's `browser_ask_user` asks for the code on your screen and continues in the same tab.

### Which one should I use for CI or headless testing?
Playwright MCP. It supports headless runs, isolated profiles, a Docker image, several browser engines, tracing and code generation. Browser MCP drives your own desktop Chrome and is not built for CI.

### Can I run several agents in the same Chrome?
With both. Playwright MCP's extension mode gives each connected client its own tab group. Browser MCP runs up to 20 sessions at once by default, each in its own colour-coded tab group.

### Who makes Browser MCP?
Browser MCP is maintained by Agent360. It is open source under the MIT license at github.com/agent360dev/browser-mcp, and it is not affiliated with Microsoft or Playwright.

## Sources (all fetched 2026-12-10)

- Playwright MCP README (options table, "User profile", "Security", tool list; 72 `browser_*` tools counted that day): https://github.com/microsoft/playwright-mcp/blob/main/README.md
- Playwright Extension README (tab ownership, tab groups, connection approval and token, `--background`, `--profile-dir-name`): https://github.com/microsoft/playwright/blob/main/packages/extension/README.md
- Playwright Extension in the Chrome Web Store (as linked from that README): https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm
- Playwright CLI (linked from the Playwright MCP README): https://github.com/microsoft/playwright-cli
- Star counts and licenses: GitHub API, https://api.github.com/repos/microsoft/playwright-mcp and https://api.github.com/repos/agent360dev/browser-mcp
- Browser MCP README on main (1.35.0): https://github.com/agent360dev/browser-mcp/blob/main/README.md
