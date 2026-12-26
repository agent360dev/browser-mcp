---
path: /compare/browsermcp-io/
seo_title: "Looking for BrowserMCP.io? Two projects, one name"
meta_description: "BrowserMCP.io and Browser MCP by Agent360 are different open-source projects with almost the same name. How to tell them apart and when to pick which."
canonical: https://browsermcp.dev/compare/browsermcp-io/
---

# Looking for BrowserMCP.io? This is a different Browser MCP

**Short answer:** you may have meant **browsermcp.io** (GitHub: [BrowserMCP/mcp](https://github.com/BrowserMCP/mcp), npm: `@browsermcp/mcp`). That is a separate project with 7,530 GitHub stars (GitHub API, measured 22 December 2026). This site, **browsermcp.dev**, is **Browser MCP by Agent360** (GitHub: [agent360dev/browser-mcp](https://github.com/agent360dev/browser-mcp), npm: `@agent360/browser-mcp`). The two have nearly the same name, but they are separate teams, repos, npm packages and Chrome extensions. Neither is a fork or rebrand of the other, and we are not affiliated with them.

Both are open source, and both let AI apps such as Claude Code, Cursor and VS Code use your own signed-in Chrome. If browsermcp.io already works for you, there is no reason to switch. This page is here so you can tell the two apart.

*Browser MCP (browsermcp.dev) is maintained by Agent360. We wrote this page, so weigh it accordingly. Every claim about browsermcp.io links to their own README, site or docs below.*

```
You: Ask me for the 2FA code, then continue in this tab.
Agent: [browser_fill_secret] The login needs the 2FA code. Type it in the Browser MCP popup (the icon shows KEY) and press Fill; I will carry on in the same tab.
```

## How to tell which one you have (checked 26 December 2026)

| You see | It's |
|---|---|
| `npx @browsermcp/mcp@latest`, browsermcp.io, github.com/BrowserMCP/mcp | **browsermcp.io** |
| `npx @agent360/browser-mcp@latest`, browsermcp.dev, github.com/agent360dev/browser-mcp | **Browser MCP by Agent360** (this site) |
| One tool named `browser` that takes command lines (`goto`, `click`, `fill`…) | browsermcp.io 2.x |
| Many tools named `browser_*` (`browser_navigate`, `browser_ask_user`…) | Browser MCP by Agent360 |

## The comparison (checked 26 December 2026)

| | browsermcp.io (`@browsermcp/mcp`) | Browser MCP by Agent360 (`@agent360/browser-mcp`) |
|---|---|---|
| Your real, signed-in Chrome | Yes. "Agents use your real browser profile, so they're logged in where you are" | Yes. That is the only mode |
| Browsers | Chrome or another Chromium browser such as Edge or Brave. Not Firefox | Chrome |
| Tool surface | One `browser` tool that takes command lines. Targets are Playwright locators, CSS selectors or snapshot refs. Raw CDP with `--caps cdp` | Separately named `browser_*` tools, listed at [browsermcp.dev/docs/tools](https://browsermcp.dev/docs/tools/?utm_source=browsermcp.dev&utm_medium=compare-browsermcp-io&utm_campaign=growth) |
| Several agents at once | Each AI app gets tabs of its own, in a group named after the app. No limit is documented | 20 at once by default, each in its own colour-coded tab group. The port range can be widened |
| Several Chrome profiles | Up to 8 browsers or Chrome profiles connect to one background process. Agents can use tabs in each | A profile per client, named in the extension popup (`BROWSER_MCP_PROFILE`) |
| Asks you mid-task (a CAPTCHA, a choice) | Not in their README or command reference | `browser_ask_user` shows a card or a dialog on your screen, waits for you, then carries on. `browser_solve_captcha` tries the reCAPTCHA checkbox and hands the rest to you |
| Pairing with the extension | Click **Allow** once per computer, after checking a six-digit code | From 1.35.1: by itself on the same computer; a one-time code only as fallback |
| Stop button | **Stop** in the popup pauses every agent | Released in 1.35.0 (10 Dec 2026): **Stop all agents** in the popup |
| Runs locally | Background process on 127.0.0.1. "Everything runs on your computer" | Local stdio server. No account, no server of ours in between |
| Privacy / telemetry | Their privacy policy (Road to Ramen LLC, updated 25 December 2026) says they never receive the pages you visit or what you type. The extension sends usage data to their own analytics service and to Amplitude and PostHog; "Share usage data" in its popup settings turns that off (read 26 December 2026). | No telemetry or analytics in the extension or server ([privacy](https://browsermcp.dev/privacy?utm_source=browsermcp.dev&utm_medium=compare-browsermcp-io&utm_campaign=growth)) |
| License | Apache-2.0 | MIT |
| GitHub stars (GitHub API, measured 22 December 2026) | 7,530 | 73 |
| Install | Extension from the Chrome Web Store, plus `claude mcp add --scope user browsermcp -- npx @browsermcp/mcp@latest` | Extension from the Chrome Web Store, plus `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest` |

## When to pick browsermcp.io instead

- **You already use it and it works.** Keep it. It is actively developed. Their site announces "Browser MCP 2.0", which npm shows as `2.0.0`, published 26 Oct 2026. npm `latest` is `2.5.0`, published 12 Nov 2026, and the newest commit on their default branch is from 16 December 2026 (both measured 22 December 2026).
- **You want the bigger, more established project.** They have more than a hundred times our GitHub stars (7,530 against 73, GitHub API, measured 22 December 2026).
- **You prefer one tool with short command lines.** A single `browser` tool keeps the client's tool list short, and their home page says a whole task often fits in one tool call. Raw Chrome DevTools Protocol access is one flag away (`--caps cdp`).
- **You use Edge, Brave or Arc.** Their docs name other Chromium browsers explicitly. Ours documents Chrome.
- **You want up to 8 Chrome profiles behind one background process,** with agents able to use tabs in each (checked 26 December 2026).

## When Browser MCP by Agent360 is the better fit

- **The task hits a step only you can do.** `browser_ask_user` stops on your screen for a CAPTCHA or a choice, and `browser_fill_secret` (from 1.37) has you type a 2FA code or a password in the extension's popup without the agent seeing it; then it carries on in the same signed-in tab.
- **You want separately named tools** that a client can allow or deny one by one, and that a model can pick from their descriptions.
- **No telemetry, no account.** What a tool reads goes only to the MCP client you configured.
- **MIT license.**

Coming from `@browsermcp/mcp` 1.x and your tool names stopped working? Their docs say 2.0 needs both the extension and the server updated (see their ["Updating from 1.x" page](https://browsermcp.io/docs/updating), checked 26 December 2026). If you would rather move, we keep a mapping at [/migrate/from-browsermcp-io/](https://browsermcp.dev/migrate/from-browsermcp-io/?utm_source=browsermcp.dev&utm_medium=compare-browsermcp-io&utm_campaign=growth).

Try ours: [Add Browser MCP by Agent360 to Chrome](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl?utm_source=browsermcp.dev&utm_medium=compare-browsermcp-io&utm_campaign=growth), then the [Claude Code guide](https://browsermcp.dev/docs/install-claude-code/?utm_source=browsermcp.dev&utm_medium=compare-browsermcp-io&utm_campaign=growth). Source: [github.com/agent360dev/browser-mcp](https://github.com/agent360dev/browser-mcp).



## Other tools in this space

If you are comparing beyond these two, three more tools reach the Chrome you are signed into. All figures here were measured 22 December 2026:

- **Browser Harness** (MIT, 19,565 GitHub stars, measured 22 December 2026): no extension; it attaches to your running Chrome over the DevTools Protocol after you tick remote debugging in `chrome://inspect`. Latest release `v0.1.16`, 7 December 2026.
- **agent-browser** (Apache-2.0, 56,695 GitHub stars and 2,908,712 npm downloads for 15-21 December 2026, measured 22 December 2026): a command-line tool with its own Chrome for Testing by default; `--auto-connect` or `--cdp` attaches to a running Chrome. Latest release `0.45.1`, 15 December 2026.
- **Claude in Chrome** (Anthropic, measured 22 December 2026): an extension for the Chrome you are signed into, available on paid Anthropic plans, in the Chrome side panel, Claude Cowork and Claude Code (Anthropic's support page).

The sources and exact quotes are on the [all-servers comparison](/compare/browser-automation-mcp-servers/).

## FAQ

### Is browsermcp.dev the same as browsermcp.io?
No. They are two separate open-source projects with nearly the same name. browsermcp.io is @browsermcp/mcp on npm and BrowserMCP/mcp on GitHub. browsermcp.dev is Browser MCP by Agent360: @agent360/browser-mcp on npm and agent360dev/browser-mcp on GitHub. Neither is a fork of the other.

### Which one do I have installed?
Look at your MCP config. npx @browsermcp/mcp is browsermcp.io. npx @agent360/browser-mcp is Browser MCP by Agent360. In browsermcp.io 2.x your agent has one tool named browser (checked 26 December 2026). With Agent360's version it has many tools named browser_ something.

### Can I install both?
You can install both. We have not tested them on the same tab, and two browser tools in one AI app give the model two ways to do the same thing, so most people should pick one.

### Are both open source?
Yes. browsermcp.io is Apache-2.0 and Browser MCP by Agent360 is MIT. Their MCP server and the extension's browser control are on GitHub, with an extension you can build yourself. Ours: the source of both the extension and the server is on GitHub.

### Who maintains Browser MCP on browsermcp.dev?
Browser MCP on browsermcp.dev is maintained by Agent360 and is not affiliated with browsermcp.io.

## Sources (fetched and measured 22 December 2026)

- BrowserMCP/mcp README (how it works, pairing, Chromium-only, Apache-2.0): https://github.com/BrowserMCP/mcp/blob/main/README.md
- browsermcp.io home page ("Browser MCP 2.0 is here", single `browser` tool, Stop button, 127.0.0.1, setup): https://browsermcp.io
- browsermcp.io docs: quickstart https://browsermcp.io/docs, the browser tool https://browsermcp.io/docs/browser-tool, how it works (up to 8 browsers/profiles) https://browsermcp.io/docs/how-it-works, using it https://browsermcp.io/docs/usage
- browsermcp.io privacy policy (Road to Ramen LLC, last updated 25 December 2026, read 26 December 2026): https://browsermcp.io/privacy
- Updating from 1.x: https://browsermcp.io/docs/updating · changelog: https://browsermcp.io/changelog (both read 26 December 2026)
- npm registry, `@browsermcp/mcp` latest 2.5.0 (published 12 Nov 2026; still `latest` on 22 December 2026; 2.0.0 published 26 Oct 2026): https://registry.npmjs.org/@browsermcp/mcp
- Newest commit on the default branch (16 December 2026, measured 22 December 2026): https://api.github.com/repos/BrowserMCP/mcp/commits?per_page=1
- Star counts and licenses: GitHub API, https://api.github.com/repos/BrowserMCP/mcp and https://api.github.com/repos/agent360dev/browser-mcp
- Browser MCP by Agent360 README on main (1.35.1): https://github.com/agent360dev/browser-mcp/blob/main/README.md
