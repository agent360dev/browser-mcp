// KILDE: tabellen GENMAALT 2026-12-13 kl. 23.37-23.38 CET for alle fem raekker paa én gang: GitHub REST API (stjerner + /commits?per_page=1 = nyeste commit paa default-grenen, ikke pushed_at), npm downloads API last-week (= 6.-12. dec.), npm-registrets latest + time, PyPI JSON for browser-use. browsermcp.io's GitHub-hul: sidste commit foer 9db12f2 2025-04-24, foerste efter 43bcd1d 2026-10-27 (0 commits 2025-04-25 til 2026-10-26, API 2026-12-13); MEN browsermcp.io/changelog viser udvidelses-udgivelser i hullet (v1.3.4 2025-05-07, v1.4.0 2026-10-18) - saa skriv «ingen commits», ALDRIG «stille/doed». Seneste udgivelse (changelog + npm latest, 2026-12-13): MCP-server 2.5.0 og udvidelse 2.2.3, begge 2026-11-12. De oevrige tal i teksten (CrUX) er fra 2026-07-21 og staar med deres egen dato; Chrome Web Store 100.000 mod 2.000 er fra 2026-11-13 og IKKE genmaalt (butikkens side kan ikke laeses uden JS/samtykke); Playwrights 72 vaerktoejer er genoptalt 2026-12-13 i den udgivne `@playwright/mcp@0.0.87` (npm latest). ⛔ Ingen relative tider.
// SOURCE (8.2, measured 14 December 2026 00.26-00.40 CET, own reads, GET only): rows 6-8 of the table and the section on the three added tools. Browser Harness: GitHub API browser-use/browser-harness (19,474 stars, MIT, newest commit on main 2026-12-09T03:08Z, release v0.1.16 2026-12-07), PyPI browser-harness 0.1.16 (uploaded 2026-12-07), README at tag v0.1.16. agent-browser: GitHub API vercel-labs/agent-browser (56,227 stars, Apache-2.0, newest commit on main 2026-12-12T06:11Z), npm agent-browser latest 0.45.0 (2026-11-25), downloads 2026-12-06..2026-12-12 = 3,269,898, README identical in the npm tarball and at tag v0.45.0, agent-browser.dev/cdp-mode. Claude in Chrome: support.claude.com article 12012173, code.claude.com/docs/en/chrome, claude.com/claude-in-chrome, Chrome Web Store listing fcoeoabgfenejglbffodgkkbkcdhcgfn (version and user count read from the page's embedded listing data; the same read gave 100,000 users for the browsermcp.io listing, which matches the 2026-11-13 reading). Exact quotes are in .sv-fund.md. ⛔ No relative times. ⚠️ Rows 1-5 are NOT re-measured: they keep their 2026-12-13 dates.

# Browser MCP servers, compared

*Suggested URL: `/compare/browser-automation-mcp-servers` · Suggested title tag: "Browser Automation MCP Servers Compared (2026): Playwright, Chrome DevTools, Browser Use, Browser MCP" · Suggested meta description: "Dated, sourced comparison of eight browser automation tools: which browser each one actually drives, maintenance status, and when to pick which." · Last verified: December 22, 2026*

---

**Short answer:** for CI/CD and headless scale, use **Playwright MCP**. For performance tracing and DevTools-grade debugging, use **Chrome DevTools MCP**. For a Python agent library that uses its maker's cloud browser by default and can also drive a local one, use **Browser Use**. If the job needs your **real, already-logged-in Chrome** - your cookies, your 2FA, your sessions - that is the niche the two projects named "Browser MCP" occupy: **browsermcp.io** (much larger, and shipping again since 26 October 2026: latest release 2.5.0 on 12 November 2026 (measured 22 December 2026); its public GitHub repo had no commits from 2025-04-24 to 2026-10-27) and **Browser MCP by Agent360** (this site - smaller). Three more tools reach your real Chrome without being a Browser MCP: **Browser Harness** and **agent-browser** attach over Chrome's remote-debugging switch, and **Claude in Chrome** is Anthropic's own extension, available on paid Anthropic plans (all three measured 22 December 2026, details below). All rows of the table were pulled from public APIs on 22 December 2026; other figures on the page carry their own dates.

## The eight projects at a glance

| Project | GitHub stars | Last commit | npm downloads/week | Latest release | Drives which browser? |
|---|---|---|---|---|---|
| [Playwright MCP](https://github.com/microsoft/playwright-mcp) | 41,338 | 2026-12-21 (measured 22 December 2026) | 13,624,236 | 0.0.88 (2026-12-17) | Own managed profile (isolated or persistent); real Chrome via opt-in `--extension` or `--cdp-endpoint` |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 64,078 | 2026-12-22 (measured 22 December 2026) | 3,723,445 | 1.17.0 (2026-12-17) | Own dedicated profile; attach to your running Chrome via opt-in `--autoConnect` (Chrome 144+), or to a separate profile via `--browser-url` |
| [Browser Use](https://github.com/browser-use/browser-use) | 124,125 | 2026-12-16 (measured 22 December 2026) | n/a (Python/PyPI) | 1.0.12 (2026-12-08) | A Browser Use Cloud browser by default; a fresh local one or your open Chrome (`Browser('chrome')`) as documented options |
| [browsermcp.io](https://github.com/BrowserMCP/mcp) | 7,530 | 2026-12-16 (measured 22 December 2026) | 21,542 | 2.5.0 (2026-11-12) | **Your real Chrome** (extension) |
| [Browser MCP by Agent360](https://github.com/agent360dev/browser-mcp) | 73 | 2026-12-21 (measured 22 December 2026) | 1,220 | 1.35.0 (2026-12-10) | **Your real Chrome** (extension) - only mode |
| [Browser Harness](https://github.com/browser-use/browser-harness) | 19,565 | 2026-12-09 (measured 22 December 2026) | n/a (Python/PyPI) | v0.1.16 (2026-12-07) | Your running Chrome, attached over the DevTools Protocol once you tick remote debugging in `chrome://inspect`; no extension |
| [agent-browser](https://github.com/vercel-labs/agent-browser) | 56,695 | 2026-12-22 (measured 22 December 2026) | 2,908,712 | 0.45.1 (2026-12-15) | Own Chrome for Testing by default; your running Chrome through opt-in `--auto-connect` or `--cdp` |
| [Claude in Chrome](https://claude.com/claude-in-chrome) | n/a (Chrome Web Store extension) | n/a | n/a | 1.0.121 (extension version in its Chrome Web Store listing, measured 22 December 2026) | **Your real Chrome** (extension); available on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code |

*(All rows were fetched on 22 December 2026, from the GitHub API, the npm registry and downloads APIs, PyPI and the Chrome Web Store listing. "Last commit" is the newest commit on each default branch, not the repository's `pushed_at`. Downloads are for the week of 15-21 December 2026 in every row. Browser Harness ships on PyPI and Claude in Chrome through the Chrome Web Store, so neither has an npm figure. Star counts and downloads move daily; the dates are the durable signal.)*

## The one question that separates them

```
You:     Open the billing page - I'm already logged in there.

A server that drives its own browser:
         I'm at the login page. What are the credentials?

A server that drives yours:
         [navigates]
         Here's the invoice total for August.
```

Every other difference in the table below - maintenance, stars, downloads - matters
less than which of those two answers you get.

## Which browser does each one actually drive?

This is the axis that decides most real-world choices, and it splits the field cleanly:

- **Fresh/managed browser by default:** Playwright MCP, Chrome DevTools MCP, Browser Use, and agent-browser (its README: "Chrome for Testing is the default browser", measured 22 December 2026). Clean-room profiles are a *feature* here - reproducible CI runs, no cookie contamination. The cost: you start signed out, so logins and 2FA prompts need a plan. Browser Use's cloud browsers do solve CAPTCHAs automatically (their README, read 26 December 2026).
- **Your real, logged-in Chrome:** the two Browser MCPs and Claude in Chrome, each through an extension, and Browser Harness, which has no extension and attaches to your running Chrome over the DevTools Protocol (measured 22 December 2026). The agent inherits the sessions you are signed into. The cost: it is your actual browser - not something you point at a farm of 50 parallel instances.

Honest note: Playwright MCP does offer an opt-in `--extension` mode to connect to a running Chrome/Edge, and Chrome DevTools MCP can attach to your running Chrome with `--autoConnect` (Chrome 144+). Neither is the default: both start their own browser profile unless you opt in. agent-browser is the same shape: it can attach to a running Chrome with `--auto-connect` or `--cdp`, but its default is its own browser (measured 22 December 2026).

## What about the two projects both called "Browser MCP"?

An accident of naming: [browsermcp.io](https://browsermcp.io) (`@browsermcp/mcp`) and this project (`@agent360/browser-mcp`) are unaffiliated but solve the same problem the same way - a Chrome extension plus a local stdio MCP server. Both have published releases since 26 October 2026. browsermcp.io's public GitHub repo had no commits from 2025-04-24 to 2026-10-27 (its own changelog lists extension releases 1.3.4 on 2025-05-07 and 1.4.0 on 2026-10-18 in that period), and it has shipped six npm versions since, `2.0.0` (2026-10-26) to `2.5.0` (2026-11-12), still with no GitHub release (checked 22 December 2026). Latest release 2.5.0 on 2026-11-12 (npm `latest` and the changelog, measured 22 December 2026). The practical difference is shape: since `2.0.0` theirs exposes a single `browser` tool that takes command lines, and it is far larger (100,000 Chrome Web Store users to our 3,000, measured 22 December 2026); this project exposes 51 tools in version 1.37, each separately named. We keep a dated, sourced side-by-side on the [dedicated comparison page](/compare/browsermcp-io/).

## What about Browser Harness, agent-browser and Claude in Chrome?

All figures in this section were measured 22 December 2026, on the version each project has published.

- **Browser Harness** ([browser-use/browser-harness](https://github.com/browser-use/browser-harness), MIT): its README at `v0.1.16` (published 7 December 2026) says it "lets Claude Code, Codex or Cursor use your real Chrome browser" and talks to Chrome over the DevTools Protocol. What you approve in your own Chrome, in its words: "Whole browser: on Chrome 144+, tick remote debugging in chrome://inspect, then click Allow". The same README says "Browser Harness is now the engine inside Browser Use", points to the `browser-use` CLI as the way in, and says the `browser-harness` command keeps working. 19,565 GitHub stars and a last commit on 2026-12-09 (measured 22 December 2026).
- **agent-browser** ([vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser), Apache-2.0): a command-line tool; its README (`0.45.1`, published 15 December 2026) says "Chrome for Testing is the default browser. You can also attach to a running Chrome with `--cdp` or `--auto-connect`", and `agent-browser mcp` starts an MCP server over stdio. Its CDP-mode page says "Chrome 144+ shows a remote-debugging permission prompt on the first connection". 56,695 GitHub stars, a last commit on 2026-12-22, and 2,908,712 npm downloads in the week of 15-21 December 2026 (measured 22 December 2026; downloads count installs and CI runs, not people).
- **Claude in Chrome** (Anthropic): Anthropic's support page says it "is available on paid plans (Pro, Max, Ultra, Team, and Enterprise), in the Chrome side panel, Claude Cowork, and Claude Code". Its Claude Code documentation adds that Claude "shares your browser’s login state" and, at a login page or CAPTCHA, "pauses and asks you to handle it manually", and that signing in to Claude Code with an API key or a `claude setup-token` token keeps the Chrome integration off. Its Chrome Web Store listing shows version 1.0.121 (measured 22 December 2026).

So the line between Claude in Chrome and Browser MCP is not who asks you at a CAPTCHA: both do. It is where each runs and what it needs. Browser MCP is an MCP server for any MCP client that can run local stdio servers and needs no Anthropic plan; Claude in Chrome runs in the three Anthropic places above and needs a paid Anthropic plan. Browser Harness and agent-browser reach your Chrome through its remote-debugging switch; Browser MCP reaches it through an extension.

## Which is most actively maintained?

By last commit, from the table above (measured 22 December 2026): Chrome DevTools MCP and agent-browser (2026-12-22), Playwright MCP and Browser MCP by Agent360 (2026-12-21), Browser Use and browsermcp.io (2026-12-16), Browser Harness (2026-12-09). The table has no commit date for Claude in Chrome, a Chrome Web Store extension. The archived official **Puppeteer MCP** (`@modelcontextprotocol/server-puppeteer`) deserves a mention because it still shows about 26k npm downloads/week (25,675 for 15-21 December 2026): it was moved to `modelcontextprotocol/servers-archived` and last saw a commit 2025-05-15 (measured 22 December 2026) - if you are choosing a dependency, choose something maintained.

## When should you *not* pick each?

Every tool on this page loses somewhere. Playwright MCP starts signed out unless you opt in to its extension or a CDP attach. The real-Chrome tools (including ours) are the wrong tool for CI pipelines, serverless scale-out, or anything that must run 50 instances in parallel - we say so explicitly in [When NOT to use Browser MCP](/docs/when-not-to-use/). Browser Use's library assumes Python; its CLI and MCP server work from your coding agent. Browser Harness and agent-browser are command-line tools that your agent runs from a shell (both also offer an MCP server), and both reach your Chrome through its remote-debugging prompt rather than an extension. Anthropic's support page names the Chrome side panel, Claude Cowork and Claude Code as the places Claude in Chrome is available, on paid plans (measured 22 December 2026): Cursor and Codex are not on that list, so if you work there, or have no paid Anthropic plan, pick another tool. Chrome DevTools MCP sends performance-trace URLs to Google's CrUX API and collects usage statistics by default (both can be disabled with flags - documented in its README, checked 22 December 2026).

## FAQ

**Which MCP server should I use for browser automation in CI?**
Playwright MCP - managed profiles, headless mode, 72 documented tools (counted 22 December 2026), and the scale evidence of 13.6M npm downloads in the week of 15-21 December 2026. It also ships a Chrome extension for using your own logged-in browser, so that is no longer a reason to pick us over it.

**Which MCP server can use my existing Chrome logins?**
The two "Browser MCP" projects drive your real Chrome by default. Both are shipping code: browsermcp.io's last commit was 2026-12-16 and ours 2026-12-21 (checked 22 December 2026). Claude in Chrome does too, on a paid Anthropic plan, and Browser Harness and agent-browser can attach to a running Chrome through its remote-debugging prompt (all three measured 22 December 2026).

**Do I need a paid plan for Claude in Chrome?**
Anthropic's support page says it "is available on paid plans (Pro, Max, Ultra, Team, and Enterprise)" (measured 22 December 2026). Browser MCP needs no Anthropic plan: it is an MIT-licensed MCP server that works in any MCP client that can run local stdio servers.

**Is Puppeteer MCP still maintained?**
No. The official `@modelcontextprotocol/server-puppeteer` was archived (moved to `servers-archived`, last commit 2025-05-15) and its npm package was last published 2025-05-12 (checked 22 December 2026).

**Are these tools free?**
The seven with a GitHub repository are open source (Apache-2.0, MIT or BSD-3-Clause, per each repository license, checked 22 December 2026). Claude in Chrome is distributed through the Chrome Web Store, and Anthropic lists it as available on paid plans (measured 22 December 2026). Browser Use additionally offers a paid cloud browser, and Browser Harness and agent-browser can also drive cloud browsers; the two Browser MCP projects run on your computer.
