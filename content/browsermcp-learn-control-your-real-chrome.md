// KILDE: tabellen GENMAALT 2026-12-13 kl. 23.37-23.39 CET med api.npmjs.org/downloads/point/last-week (= 6.-12. dec., hentet samme minut for alle fem) + GitHub-API /commits?per_page=1 (nyeste commit paa default-grenen, ikke pushed_at) samme dag. browsermcp.io's GitHub-hul: 0 commits 2025-04-25 til 2026-10-26 (API 2026-12-13), sidste commit foer 9db12f2 2025-04-24, foerste efter 43bcd1d 2026-10-27; MEN browsermcp.io/changelog viser udvidelses-udgivelser i hullet (v1.3.4 2025-05-07, v1.4.0 2026-10-18) - skriv «ingen commits», ALDRIG «stille/doed». npm 2.0.0 2026-10-26 til 2.5.0 2026-11-12; seneste udgivelse 2.5.0 (changelog + npm latest, maalt 2026-12-13). ⛔ Ingen relative tider. Vibe fundet 19/9 ved at soege paa vores EGET pitch: de staar nr. 1, vi staar ingen steder. ⚠️ Tallene er ugentlige hentninger, IKKE brugere - npm skelner ikke menneske fra CI, og det skal staa paa siden. ⚠️ Opdater tabellen naar `konkurrent-vagt.py` bliver roed; skriv ALDRIG et tal her uden at hente det samme dag.
// SOURCE (8.2b, measured 14 December 2026, own reads, GET only): the three added rows (Browser Harness, agent-browser, Claude in Chrome) use the same reads and exact quotes as content/browsermcp-compare-mcp-servers.md and content/browsermcp-compare-alternatives.md (8.2, claims table in the swarm file 6-8.2.md): GitHub API newest commit on the default branch (Browser Harness 2026-12-09, agent-browser 2026-12-12), npm downloads 2026-12-06..2026-12-12 (agent-browser 3,269,898; Browser Harness ships on PyPI, Claude in Chrome through the Chrome Web Store, so neither has an npm figure), agent-browser README 0.45.0 ("Chrome for Testing is the default browser. You can also attach to a running Chrome with `--cdp` or `--auto-connect`"), agent-browser.dev/cdp-mode ("Chrome 144+ shows a remote-debugging permission prompt on the first connection"), Browser Harness README v0.1.16 ("Whole browser: on Chrome 144+, tick remote debugging in chrome://inspect, then click Allow"), Anthropic support page 12012173 ("available on paid plans (Pro, Max, Ultra, Team, and Enterprise), in the Chrome side panel, Claude Cowork, and Claude Code"). The first five rows keep their 2026-12-13 measurement. The Claude in Chrome user count is left out on purpose (read out of hidden listing data). ⛔ No relative times.

# Control your logged-in Chrome with AI

*Suggested URL: `/learn/control-your-real-chrome` · Suggested title tag: "Control Your Real Logged-In Chrome From an AI Agent (2026)" · Suggested meta description: "Eight ways to give an AI agent your actual Chrome instead of a headless one - what each costs you, measured, including where ours loses." · Last verified: December 22, 2026*

---

**Short answer:** there are eight options on this page, they are not interchangeable, and the right one depends on a single question - *do you need the browser you are already signed into, or just a browser?*

If you only need a browser, use Playwright MCP or Chrome DevTools MCP. They are enormous, maintained by Microsoft and Google, and they will outlive everything else on this page.

If you need **the** browser - your cookies, your sessions, your 2FA state - the tools split by how they reach it, and this page is about that half.

## What "the browser you are already signed into" actually looks like

```
You:     Open the billing page and tell me August's total.

A tool that drives its own browser:
         I'm at the login page. What are the credentials?

A tool that drives yours:
         [navigates]
         14,204 kr. No login step - you were already signed in.
```

Everything below is about which tools can give you the second answer, and what each one costs
you to get it.

## The eight, measured

Weekly npm downloads for 15-21 December 2026. All rows were fetched on 22 December 2026; the last commit is the newest one on each default branch, from the GitHub API on the date in brackets. Browser Harness ships on PyPI and Claude in Chrome through the Chrome Web Store, so neither has an npm figure. Downloads count downloads, not people: npm cannot tell a human from a CI job, and a release day inflates any project's number including ours.

| Project | Downloads/week | Drives your existing Chrome? | Last commit |
|---|---|---|---|
| **Playwright MCP** (Microsoft) | 13,624,236 | Optional, via an extension or a CDP attach you set up | 2026-12-21 (measured 22 December 2026) |
| **Chrome DevTools MCP** (Google) | 3,723,445 | Optional, via `--autoConnect` (Chrome 144+) | 2026-12-22 (measured 22 December 2026) |
| **browsermcp.io** (`@browsermcp/mcp`) | 21,542 | Yes, extension | 2026-12-16 (measured 22 December 2026) |
| **Browser MCP by Agent360** (ours) | 1,220 | Yes, extension | 2026-12-21 (measured 22 December 2026) |
| **Vibe Browser** (`@vibebrowser/mcp`) | 195 | Yes, extension | 2026-12-21 (measured 22 December 2026) |
| **Browser Harness** (Browser Use) | n/a (Python/PyPI) | Yes, attached over the DevTools Protocol once you tick remote debugging in `chrome://inspect`; no extension | 2026-12-09 (measured 22 December 2026) |
| **agent-browser** (Vercel Labs) | 2,908,712 | Optional: its own Chrome for Testing by default; `--auto-connect` or `--cdp` attaches to a running Chrome | 2026-12-22 (measured 22 December 2026) |
| **Claude in Chrome** (Anthropic) | n/a (Chrome Web Store extension) | Yes, extension; on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code | n/a |

## How to choose, in one pass

**You want scale, CI, or many browsers at once →** Playwright MCP. It documents headless runs, isolated profiles and a Docker image. For many browsers at once, agent-browser and Browser Harness also document cloud browsers (checked 26 December 2026).

**You want Chrome's own devtools - performance traces, network and console debugging →** Chrome DevTools MCP. It is Google's, and it exposes things no wrapper will.

**You want the Chrome you are already signed into, and you want it to keep working →** that is the extension group on npm: browsermcp.io, Vibe, and ours.

**You want that Chrome with no extension, from a terminal →** Browser Harness, or agent-browser with `--auto-connect` or `--cdp` (its default is its own Chrome for Testing). Both reach your Chrome through its remote-debugging prompt (measured 22 December 2026).

**You use Claude and have a paid Anthropic plan →** Claude in Chrome is Anthropic's own, available in the Chrome side panel, Claude Cowork and Claude Code (measured 22 December 2026). Cursor and Codex are not on that list.

**You work in ChatGPT, or in Codex chats in its desktop app →** OpenAI's own ChatGPT browser extension uses the browser you are signed into (read 26 December 2026). It is not in the table on this page; its row is on [all servers compared](/compare/browser-automation-mcp-servers/).

**One thing to know about the most-downloaded of the three extension servers on npm.** `@browsermcp/mcp`'s public GitHub repo had no commits from 24 April 2025 to 27 October 2026 (its own changelog lists extension releases 1.3.4 on 7 May 2025 and 1.4.0 on 18 October 2026 in that period), and it has shipped six npm versions since, `2.0.0` on 26 October to `2.5.0` on 12 November 2026. Latest release: 2.5.0 on 12 November 2026 (npm `latest` and the changelog, measured 22 December 2026). Through the gap, the recurring reports - "No connection to browser extension", "MV3 service worker killed on idle", "No tab with given id" - had, as we read them at the time, one root cause: an MV3 service worker holds the connection, and Chrome evicts it after about 30 seconds idle (Chrome docs, read 26 December 2026). That is our guess, not confirmed by their maintainers. `2.0.0` was a rewrite: it replaced the thirteen named tools with a single `browser` tool, and the published `2.5.0` README describes reconnecting after a service-worker restart. We have not run `2.5.0`, so whether that ends the failure is unmeasured. If your prompts name the old tools, read [/compare/browsermcp-io/](https://browsermcp.dev/compare/browsermcp-io/) first.

## What we do differently, and where we lose

Ours keeps the connection in an **offscreen document** instead of the service worker, which is why the eviction failure above does not happen. And when a step genuinely needs a person - a 2FA code or a choice only you can make - it stops and asks you on your own screen, then carries on in the same tab. A CAPTCHA it cannot clear, the agent asks you to solve. If its dialog covers the page, press Skip, solve the CAPTCHA in the tab, and tell the agent.

**Where we thought we lost, measured on 19 September 2026:** a framework-controlled `<select>`. The fault was our own test page, not React; 1.30.0 lands the choice on real React. The method, the raw result and the retraction are on [/learn/tools-that-lie/](https://browsermcp.dev/learn/tools-that-lie/), including the two other cases we measured where nobody lied.

**And where the field trails us on size:** Vibe is about 6 times smaller than us by downloads (195 against our 1,220 in the week of 15-21 December 2026).

## The question worth asking before any of them

Not all eight start in your browser: Playwright MCP, Chrome DevTools MCP and agent-browser start with a browser of their own and reach yours only if you opt in (for agent-browser, with `--auto-connect` or `--cdp`, measured 22 December 2026). Only some of them tell you when they failed.

A tool that answers "clicked" when nothing was clicked is worse than one that errors: the agent builds three more steps on top of a click that never happened, and the damage shows up somewhere unrelated. We measured our own tools against that and found nine cases where we lied - the whole list is on the page linked above, our own failures included.

Whichever you pick, try this once: point it at a background tab and ask it to click something. Then check whether the page actually changed.

## Frequently asked questions

**Is there one that works without any extension?**
Yes - four of them. Playwright MCP (`--cdp-endpoint=remote-debugging://chrome`) and Chrome DevTools MCP (`--autoConnect`) attach once you turn on remote debugging in `chrome://inspect` (checked 26 December 2026). A debugging port is the older way: any program on your machine can use it, and Chrome requires a separate profile. Browser Harness and agent-browser also attach without an extension: Browser Harness's README says to tick remote debugging in `chrome://inspect` on Chrome 144+ and click Allow, and agent-browser's documentation says Chrome 144+ shows a remote-debugging permission prompt on the first connection (both measured 22 December 2026).

**Do any of these see my passwords?**
They can read more than you see: the value of a filled-in field, anything page JavaScript can reach, and with some tools cookies. Treat an agent in your browser as able to read what you are signed into. Read the permission list before installing any of them, ours included.

**Which one is most likely to still work in a year?**
Playwright MCP and Chrome DevTools MCP have Microsoft and Google behind them, Claude in Chrome has Anthropic, and agent-browser is a Vercel Labs project (GitHub organization `vercel-labs`, measured 22 December 2026). Among the three extension servers on npm (browsermcp.io, Vibe and ours), judge by the last-commit column above rather than by the download column.

**Why does browsermcp.io have the most downloads of the three extension servers on npm?**
Because downloads count installs and CI runs, not people. Its first npm release was in April 2025, and configs that point to `@browsermcp/mcp@latest` pick up each new version (checked 26 December 2026). That is also why this page leads with the measurement rather than with the ranking.
