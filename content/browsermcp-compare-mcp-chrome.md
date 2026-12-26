// KILDE: alle tal selv-maalt 2026-12-13 ca. kl. 23.38 CET (IKKE fra subagent): GitHub API (stjerner, /commits?per_page=1 = nyeste commit paa default-grenen, archived, search/issues type:issue state:open for aabne issues UDEN pull requests) + npm downloads API last-week (2026-12-06 til 2026-12-12): mcp-chrome 12.584★ / 210 aabne issues / sidste commit 2026-01-06 / ikke arkiveret · mcp-chrome-bridge 621 dl/uge (latest 1.0.31, 2025-12-30) · vores 2.453 dl/uge · 71★ · 14 aabne issues · sidste commit 2026-12-13 · chrome-devtools-mcp 63.565★ / sidste commit 2026-12-11. Bevidst fair: mcp-chrome er stoerre end os paa stjerner og det siges rent ud; vi er stoerre paa ugentlige hentninger og det siges ogsaa. Ingen feature-paastande om deres projekt jeg ikke har verificeret. ⛔ Ingen relative tider.
// SOURCE (8.2, measured 14 December 2026, own reads, GET only): the paragraph on Browser Harness, agent-browser and Claude in Chrome under "The wider field"; sources and exact quotes are in .sv-fund.md. The mcp-chrome numbers above keep their 2026-12-13 measurement. ⛔ No relative times.

# Browser MCP vs mcp-chrome

*Suggested URL: `/compare/mcp-chrome` · Suggested title tag: "Browser MCP vs mcp-chrome (2026): Is mcp-chrome Still Maintained?" · Suggested meta description: "Both drive your real Chrome through an extension. A dated, sourced comparison of size, activity and support - including when each last shipped a commit." · Last verified: December 22, 2026*

---

**Short answer:** these two are the closest direct equivalents in the MCP world - both are a Chrome extension plus a local MCP server that let an AI agent drive your **real, already-logged-in browser** rather than a headless one. [mcp-chrome](https://github.com/hangwin/mcp-chrome) is by far the bigger project by GitHub stars (12,601 to our 73, both measured 22 December 2026). The difference that decides it for most people is activity: mcp-chrome's last commit was **6 January 2026**; this project's last commit was **21 December 2026** (both measured 22 December 2026). If you want the larger community, take mcp-chrome. If you want something with more recent commits, that is the gap we fill.

## The numbers, dated

All figures pulled from the GitHub and npm APIs on **22 December 2026** (npm downloads are for 15-21 December 2026). They move; the dates are what matter.

| | mcp-chrome | Browser MCP by Agent360 |
|---|---|---|
| GitHub stars | **12,601** | 73 |
| Last commit | **6 January 2026** (measured 22 December 2026) | 21 December 2026 (measured 22 December 2026) |
| Open issues (pull requests not counted) | 210 | 7 |
| npm downloads/week | 802 (`mcp-chrome-bridge`) | **1,220** (`@agent360/browser-mcp`) |
| License | MIT | MIT |
| Runs locally | Yes | Yes |

We are the smaller project by GitHub stars, and there is no point pretending otherwise. By weekly npm downloads we are the larger one, but downloads count installs and CI runs, not people, and a release day inflates them. Measured 22 December 2026, our last commit was 21 December 2026 and theirs was 6 January 2026.

## What using it looks like

```
You:     Open example.com and take a screenshot.

Claude:  [browser_navigate, then browser_screenshot]
         <image>
```

Both projects answer that one, because both drive the Chrome you already have. The
numbers below are where they part.

## Is mcp-chrome still maintained?

This is the question people ask. Here is the public record, with dates.

The public record measured on **22 December 2026** shows **last commit 6 January 2026** and 210 open issues. The repository is not archived (GitHub API, measured 22 December 2026), so "abandoned" would be too strong a word - projects go quiet and come back. Its newest npm package, `mcp-chrome-bridge` 1.0.31, was published 30 December 2025 (measured 22 December 2026). Check the current repo before choosing a dependency: [github.com/hangwin/mcp-chrome](https://github.com/hangwin/mcp-chrome).

One practical note that has nothing to do with quality: 46 of 100 sampled open issue titles in mcp-chrome contain Chinese characters (GitHub search API, measured 22 December 2026). That is worth knowing for English-speaking teams, and it is not a criticism of the project.

## Where mcp-chrome is the better pick

We would rather you choose correctly than choose us:

- **You want the larger, more proven user base.** 12,601 GitHub stars (measured 22 December 2026) against our 73 show a far larger community.
- **You already run it and it works.** A quiet repo is not a broken one. If mcp-chrome does what you need today, switching costs you time for no gain.

## Where this project fits instead

- **You need a maintained dependency.** If a bug blocks you, someone should be shipping fixes. Our commit history is public; judge it the same way we just asked you to judge theirs.
- **You want English docs** - including [install guides per client](/docs/install-claude-code/), a [full tool reference](/docs/tools/), and a published [troubleshooting page listing our own known bugs](/docs/troubleshooting/).
- **You want the boundaries stated.** We publish [when *not* to use this](/docs/when-not-to-use/), including that we deliberately do not build bot-detection evasion.

## The wider field

Neither of these is the biggest browser-automation MCP server. Google's [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (64,078 stars, last commit 22 December 2026, GitHub API, measured 22 December 2026) and [Playwright MCP](https://github.com/microsoft/playwright-mcp) are larger and better resourced - but both start from a browser they manage themselves. Each can also attach to a Chrome you are already signed into, Playwright MCP through its opt-in extension and Chrome DevTools MCP through a remote debugging port, as a setup of its own. Three more tools reach your signed-in Chrome, all measured 22 December 2026: **Browser Harness** (MIT, 19,565 GitHub stars, no extension, attaches over the DevTools Protocol after you tick remote debugging in `chrome://inspect`; latest release `v0.1.16`, 7 December 2026), **agent-browser** (Apache-2.0, 56,695 GitHub stars, 2,908,712 npm downloads for 15-21 December 2026; its own Chrome for Testing by default, `--auto-connect` or `--cdp` attaches to a running Chrome; latest release `0.45.1`, 15 December 2026) and **Claude in Chrome** (Anthropic's extension, available on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code, per Anthropic's support page). The full dated matrix is on the [all-servers comparison](/compare/browser-automation-mcp-servers/).

## FAQ

**Is mcp-chrome dead?**
The repository is not archived (GitHub API, measured 22 December 2026). Its last commit is 6 January 2026 (measured 22 December 2026) and 210 issues are open; check the repo for activity after that date.

**Are these two projects related?**
No. Different authors, different codebases, independently built around the same idea.

**Can I run both?**
Technically yes - they register as separate MCP servers - but they both drive your Chrome, so running them at once mostly creates confusion about which one owns a tab.

**Which has more tools?**
We document 51. We have not counted mcp-chrome's tool list, and would rather say that than guess.

**Why should I trust your comparison of a competitor?**
You shouldn't, entirely - we make one of these. Every number above is from the public GitHub and npm APIs with the date we pulled it, so you can check all of it in about two minutes.
