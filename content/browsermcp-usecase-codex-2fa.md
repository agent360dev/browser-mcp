// KILDE: vaerktoejsnavne og adfaerd laest i mcp-server/tools.js + extension/background.js 19/9-2026. Soegedata: GSC 90 dage - `codex browser mcp` 9 klik/pos 2,2 · `browser mcp codex` 6 klik/CTR 46 % · `codex captcha` pos 1,0. ⚠️ Baggrundsfane-begraensningen er MAALT 19/9 og skal blive staaende: Chrome leverer ikke taster til en fane der ikke er den viste i sit vindue, og et eget vindue loeser det IKKE (vindues-hypotesen falsificeret samme dag).

# Codex and 2FA: it asks you

*Suggested URL: `/use-cases/codex-2fa` · Suggested title tag: "Codex + 2FA: Let It Ask You for the Code (2026)" · Suggested meta description: "Codex hits a two-factor prompt and stops. With Browser MCP you type the six digits in the extension's popup, Codex never sees them, and it carries on in the same tab." · Last verified: September 19, 2026*

---

**The problem in one line:** your agent gets to the two-factor prompt and there is nothing it can do, because the code is on your phone.

Most browser automation answers this by asking you to hand over credentials, wire up an API, or store a TOTP secret in a config file. Browser MCP answers it by asking you, in a place the agent cannot read.

## What it looks like

```
You:    Log into the admin dashboard and export last month's invoices.

Codex:  [navigates, fills the login form]
        The site is asking for a 2FA code. Open the Browser MCP popup (the
        icon shows KEY), type the 6-digit code there and press Fill.

        [You type the code in the extension's popup and press Fill.]

Codex:  [continues in the same tab, exports the file]
        Done - invoices-2026-08.csv is in your Downloads.
```

The tool behind that pause is `browser_fill_secret`, new in 1.38 (it needs extension 1.38 or newer). The agent names the field and gives a short reason. A card in the extension's popup shows the page's address, the field's name and the agent's reason, marked as the agent's own words. You type the code there and press Fill, and the extension writes it into that one field and carries on in the session's tab, in the Chrome you're signed into. The agent gets `filled: true` and never the code. The code is never sent to us.

It keeps the code out of the conversation and out of Browser MCP's answers and logs. It does not stop an agent that wants the code, because the page holds it until you leave the page, and tools outside Browser MCP can read the page.

## Setting it up

Two halves, both required:

**1 - The Chrome extension.** [One click from the Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl).

**2 - The MCP server, registered with Codex:**

```bash
codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest
```

Then add these two lines under `[mcp_servers.browser-mcp]` in `~/.codex/config.toml` (`codex mcp add` does not set them; from 1.38, `npx @agent360/browser-mcp install` does in a new entry). Without them Codex stops waiting after 60 seconds, and you have up to 2 minutes to type the code:

```toml
tool_timeout_sec = 180
startup_timeout_sec = 60
```

Restart your Codex session. Full walkthrough: [Install for Codex](/docs/install-codex/).

## Two things to know before you rely on it

**The tab has to be the one in front.** Chrome does not deliver keystrokes to a tab you are not looking at - it accepts the command and drops it. Since 1.29.2 the tools tell you that instead of pretending it worked, and the fix is `browser_switch_tab`. We tried to measure whether giving the session its own window removes the problem, but that measurement probably tested a background tab: the tool moved the tab back into the session's first window (found on 9 October 2026, fixed in 1.30.2). Until it is measured again, treat a window without focus like a background tab.

**The code is still yours to read.** We do not read your phone, your authenticator or your SMS. The agent asks; you answer. That is the whole mechanism.

## Where this beats the alternatives

| | Browser MCP | A fresh headless browser | Storing a TOTP secret |
|---|---|---|---|
| Needs your credentials | No | Yes | Yes |
| Survives the site changing its login | Yes | Often not | Usually |
| You stay in control of the code | Yes | - | No |

## Frequently asked questions

**Does it work with SMS codes too?**
Yes. The tool does not care where the code came from - the card asks, you type.

**Can it read the code from my Gmail instead of asking me?**
Yes, if your mail is signed in in the same Chrome: the agent opens Gmail in a new tab with `browser_navigate` (`new_tab: true`), reads the code, and switches back to the login tab with `browser_switch_tab`. That is a different flow and it works, but it needs your mail to be in that browser. (The agent works in tabs its own session opened, not in tabs you opened yourself.)

**What if I am not at my desk when it asks?**
It waits for up to 2 minutes. When that runs out, the tool answers `secret-expired` and fills nothing, rather than guessing.

**Which other clients does this work with?**
All of them - the tool is the same. [Claude Code](/docs/install-claude-code/), [Cursor](/docs/install-cursor/), [VS Code](/docs/install-vscode/), [Cline](/docs/install-cline/), [Gemini CLI](/docs/install-gemini-cli/), [Zed](/docs/install-zed/), [Kiro](/docs/install-kiro/), [Continue.dev](/docs/install-continue/).
