// KILDE: tabellen GENMAALT 2026-12-13 kl. 23.37 CET, samme minut for alle fem: api.npmjs.org/downloads/point/last-week (= 6.-12. dec.) og npm-registrets `time` for latest. browsermcp.io's GitHub-hul: 0 commits 2025-04-25 til 2026-10-26 (API 2026-12-13), sidste commit foer 9db12f2 2025-04-24, foerste efter 43bcd1d 2026-10-27; MEN browsermcp.io/changelog viser udvidelses-udgivelser i hullet (v1.3.4 2025-05-07, v1.4.0 2026-10-18) - skriv «ingen commits», ALDRIG «stille/doed». npm 2.0.0 2026-10-26 til 2.5.0 2026-11-12; seneste udgivelse 2.5.0 (changelog + npm latest, maalt 2026-12-13). Deres 2.x-genforbindelse laest i den UDGIVNE 2.5.0-README paa npm 13/11 - IKKE koert. ⛔ Ingen relative tider. Resten af siden (Vibe-fundet, select-tilbagetraekningen) er fra 19-20/9-2026. ⚠️ Siden findes fordi en soegning paa VORES eget pitch 19/9 gav ni resultater uden os. ⚠️ Hentninger er IKKE brugere - npm skelner ikke menneske fra CI, og en udgivelsesdag oppuster ethvert projekts tal, ogsaa vores. Det skal blive staaende paa siden. ⚠️ Opdater naar `konkurrent-vagt.py` bliver roed.
// SOURCE (8.2, measured 14 December 2026, own reads, GET only): the table of three added tools (Browser Harness, agent-browser, Claude in Chrome) uses the same reads as content/browsermcp-compare-mcp-servers.md; sources and exact quotes are in .sv-fund.md. Also re-read 14 December 2026: npm `@browsermcp/mcp` latest is still 2.5.0 (published 2026-11-12T12:00Z; 2.0.0 published 2026-10-26T23:33Z). The five-row table keeps its 2026-12-13 measurement. ⛔ No relative times.

# Browser MCP alternatives, measured

*Suggested URL: `/compare/browser-mcp-alternatives` · Suggested title tag: "Browser MCP Alternatives (2026): Eight Options, Measured" · Suggested meta description: "Looking for an alternative to Browser MCP? Eight real options with downloads, maintenance status and what each one costs you - including where ours loses." · Last verified: December 22, 2026*

---

**If you are here because `@browsermcp/mcp` stopped working:** its public GitHub repo had no commits from 24 April 2025 to 27 October 2026 (its own changelog lists extension releases 1.3.4 on 7 May 2025 and 1.4.0 on 18 October 2026 in that period), and it has shipped six npm versions since, `2.0.0` on 26 October to `2.5.0` on 12 November 2026. Latest release: 2.5.0 on 12 November 2026 (npm `latest` and the changelog, measured 22 December 2026). The rewrite landed in `2.0.0`: it replaced the thirteen named tools with a single `browser` tool that takes command lines. So there are two different situations. On the old `0.1.3`, the recurring failures looked to us like one cause. On 2.x, the tool names your config or prompts reference no longer exist. Either way, you are not doing anything wrong.

If you are here to compare before choosing, the table below is measured, not ranked.

## What it looks like when you have the right one

```
You:     Open the billing page and tell me August's total.

The wrong tool:
         I'm at the login page. What are the credentials?

The right tool:
         [navigates]
         14,204 kr. No login step - you were already signed in.
```

Every option below can give you the second answer. They differ in what it costs you.

## The five, measured 22 December 2026

Downloads are for the week of 15-21 December 2026, all fetched on 22 December 2026. They count downloads, not people: npm cannot tell a human from a CI job.

| Project | Downloads/week | Last release | Drives your existing Chrome |
|---|---|---|---|
| **Playwright MCP** (Microsoft) | 13,624,236 | `0.0.88`, 17 December 2026 | Optional - extension mode, or a CDP attach you set up |
| **Chrome DevTools MCP** (Google) | 3,723,445 | `1.17.0`, 17 December 2026 | Optional - `--autoConnect` (Chrome 144+) |
| **`@browsermcp/mcp`** (browsermcp.io) | 21,542 | `2.5.0`, 12 November 2026 | Yes, extension |
| **Browser MCP by Agent360** (ours) | 1,220 | `1.35.0`, 10 December 2026 | Yes, extension |
| **`@vibebrowser/mcp`** (Vibe) | 195 | `0.3.6`, 21 August 2026 | Yes, extension |

## Three more, measured 22 December 2026

Three tools that people also reach for when they want an agent in their own Chrome. Downloads are for the week of 15-21 December 2026, fetched on 22 December 2026; releases are the ones each project has published (measured 22 December 2026).

| Added tool | Downloads/week | Last release | Drives your existing Chrome |
|---|---|---|---|
| **Browser Harness** (Browser Use) | n/a, it ships on PyPI | `v0.1.16`, 7 December 2026 | Yes, attached over the DevTools Protocol once you tick remote debugging in `chrome://inspect`. No extension |
| **agent-browser** (Vercel Labs) | 2,908,712 | `0.45.1`, 15 December 2026 | Optional - its own Chrome for Testing by default; `--auto-connect` or `--cdp` attaches to a running Chrome |
| **Claude in Chrome** (Anthropic) | n/a, a Chrome Web Store extension | extension `1.0.121` in the store listing | Yes, as an extension. Available on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code |

Browser Harness has 19,565 GitHub stars and agent-browser 56,695 (GitHub API, measured 22 December 2026). Browser Harness's own README says it is "now the engine inside Browser Use" (measured 22 December 2026), so if you are choosing between the two, read the [browser-use comparison](/compare/browser-use/) too. The plan and surfaces for Claude in Chrome are quoted from Anthropic's support page on the [all-servers comparison](/compare/browser-automation-mcp-servers/).

## Why it has the most downloads of the extension-based three

Because downloads count installs and CI runs, not people. Its first npm release was in April 2025, and configs that point to `@browsermcp/mcp@latest` pick up each new version (checked 26 December 2026).

During that gap in public commits, these were the failures people reported there. Our reading of them at the time, not re-measured since, was one bug wearing different clothes:

- *"No connection to browser extension"*
- *"MV3 service worker killed on idle"*
- *"No tab with given id"* - always the **same** stale id
- *"Read operations work but write operations (click, type, hover) fail"*

Chrome evicts an MV3 service worker after about 30 seconds idle (Chrome docs, read 26 December 2026). In our reading, that worker held the socket to the local server and the tab id it was given. When it dies, the socket dies with it and the stored id goes stale, while the connection looks fine from outside. Our guess, not confirmed by their maintainers: reads look up the active tab, writes use the stored id.

If that reading is right, no configuration could fix it. Their 2.x line is a rewrite, and its published `2.5.0` README describes a daemon that waits up to 10 seconds for a browser whose service worker restarted and keeps each session's tabs meanwhile (README read 26 December 2026). We have not run `2.5.0`, so we have not measured whether that ends the failure.

## Choosing, in one pass

**You need scale, CI, or many browsers at once** → Playwright MCP. It documents headless runs, isolated profiles and a Docker image. For many browsers at once, agent-browser and Browser Harness also document cloud browsers (checked 26 December 2026).

**You need Chrome's own devtools** - performance traces, network and console debugging → Chrome DevTools MCP.

**You need the browser you are already signed into** → the extension group. Judge it by the last-release column, not the download column.

**You want that Chrome with no extension, from a terminal** → Browser Harness or agent-browser, which attach through Chrome's remote-debugging prompt (measured 22 December 2026).

**You use Claude and have a paid Anthropic plan** → Claude in Chrome is Anthropic's own, available in the Chrome side panel, Claude Cowork and Claude Code (measured 22 December 2026).

**You work in ChatGPT, or in Codex chats in its desktop app** → OpenAI's own ChatGPT browser extension uses the browser you are signed into (read 26 December 2026). It is not in the table on this page; its row is on [all servers compared](/compare/browser-automation-mcp-servers/).

## Where ours wins, and where it loses

**Wins:** the connection lives in an offscreen document rather than the service worker, so the eviction failure above does not occur. And when a step genuinely needs a person - a 2FA code or a choice only you can make - it stops and asks you on your own screen, then carries on in the same tab. A CAPTCHA it cannot clear, the agent asks you to solve. If its dialog covers the page, press Skip, solve the CAPTCHA in the tab, and tell the agent. We could not find another MCP server in this group with a tool that does that (checked 26 December 2026).

**Lost, then retracted:** on 19 September we reported a miss on a framework-controlled `<select>`. The fault was our own test page, not React; 1.30.0 lands the choice on real React. Method, raw results and the retraction: [/learn/tools-that-lie/](https://browsermcp.dev/learn/tools-that-lie/), where we also publish the nine cases our own tools got wrong before we fixed them.

## If you are switching from `@browsermcp/mcp`

If your prompts were written for their `0.1.3`, eight of its thirteen tool names are identical here (compared with the published package, 26 December 2026), so the move starts with a one-line config change. Four of the eight take different arguments. The full diff, including the three of theirs that do not exist here, is on [/migrate/from-browsermcp-io/](https://browsermcp.dev/migrate/from-browsermcp-io/).

## Frequently asked questions

**Is there an alternative that needs no extension at all?**
Yes, four of them. Playwright MCP (`--cdp-endpoint=remote-debugging://chrome`), Chrome DevTools MCP (`--autoConnect`), Browser Harness and agent-browser attach once you turn on remote debugging in `chrome://inspect` (checked 26 December 2026). A debugging port is the older way: any program on your machine can use it, and Chrome requires a separate profile.

**Which is most likely to still work in a year?**
Playwright MCP and Chrome DevTools MCP have Microsoft and Google behind them, Claude in Chrome has Anthropic, and agent-browser is a Vercel Labs project (GitHub organization `vercel-labs`, measured 22 December 2026). Among the extension-based three of the first table, go by last release.

**Do these see my passwords?**
They can read more than you see: the value of a filled-in field, anything page JavaScript can reach, and with some tools cookies. Treat an agent in your browser as able to read what you are signed into. Read the permission list before installing any of them, ours included.

**Why does this page name a smaller competitor?**
Because a comparison that only lists the ones we beat is not a comparison. Vibe has fewer weekly npm downloads than us (195 against 1,220, 15-21 December 2026).
