// KILDE: https://docs.cline.bot/mcp/configuring-mcp-servers + https://docs.cline.bot/mcp/mcp-overview (hentet 19/9-2026, to uafhaengige research-koersler enige om skema og noegle). Installationstal: marketplace.visualstudio.com/items?itemName=saoudrizwan.claude-dev = 5.376.095, hentet 19/9. ⚠️ OS-stierne til cline_mcp_settings.json staar IKKE ordret i docs.cline.bot - derfor peger siden paa UI-knappen som foerstevalg og naevner stien som sekundaer. Skriv aldrig en sti her uden at kunne citere kilden. CLI'ens sti og kommando: https://docs.cline.bot/mcp/adding-and-configuring-servers (hentet 22/12-2026) + maalt 22/12-2026 med Cline CLI 3.0.77 i en tom HOME. Faelles fil for udvidelse og CLI: github.com/cline/cline v4.1.30 apps/vscode/src/sdk/SdkController.ts og den udgivne VSIX 4.1.30 (laest 22/12-2026). Betroet mappe: cline/cline cli-v3.0.77 apps/cli/CHANGELOG.md + https://docs.cline.bot/cli/cli-reference (CLINE_TRUST_WORKSPACE).

# Install Browser MCP for Cline

*Suggested URL: `/docs/install-cline` · Suggested title tag: "Browser MCP for Cline: Drive Your Logged-In Chrome (2026)" · Suggested meta description: "Four steps. Cline drives the Chrome you are already signed in to - your cookies, your sessions, your 2FA - instead of a fresh headless browser." · Last verified: September 19, 2026*

---

**Give Cline control of your real, already-logged-in Chrome in four steps.** Your cookies, your sessions, your 2FA, instead of a blank browser that hits every login wall as a stranger.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version).

Last run: not yet

## The whole thing, in four steps

**1 - Install the Chrome extension.** One click from the [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl).

**2 - Open Cline's MCP settings.** In the Cline panel, click the **MCP Servers** icon, then **Configure MCP Servers**. That opens the right file for your install - don't go hunting for the path yourself.

**3 - Add the server.** Cline uses the `mcpServers` key:

```json
{
  "mcpServers": {
    "browser-mcp": {
      "command": "npx",
      "args": ["-y", "@agent360/browser-mcp@latest"],
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

**4 - Say this, to check it worked.** Paste it to Cline:

> Open example.com and take a screenshot.

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type. A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): the icon shows **PAIR**, so click it, paste the code within 10 minutes, press **Pair**, then say it again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). With an extension older than 1.35, the calls may still work, with a warning, until Chrome has updated it.

You get an image back instead of *"I don't have browser access"*. **That's it - you're running.**

## Things worth knowing before you hit them

**Cline watches the config file.** Saving it restarts the changed server; you do not need to reload VS Code. There is also a per-server restart button in the MCP panel.

**`autoApprove` is a loaded gun.** It is an array of tool names that run without asking you. Cline's own documentation says to limit it to safe tools, and we agree: `browser_navigate` is one thing, `browser_execute_script` is another. Leaving it empty, as above, means every call asks.

**Cline's config is not VS Code's config.** If you also use GitHub Copilot's agent mode, that reads `.vscode/mcp.json` with a completely different key (`servers`, not `mcpServers`). Two files, two schemas, same editor. Pasting one into the other fails silently.

**The CLI and the VS Code extension share one file.** Cline CLI and the current extension both read `~/.cline/data/settings/cline_mcp_settings.json`. To add the server from a terminal instead of editing that file, run `cline mcp add browser-mcp --yes -- npx -y @agent360/browser-mcp@latest`. The CLI also asks you to trust a folder before it starts there: run `cline` in your project folder and choose **Yes, I trust this folder**.

## What Cline can do with your real browser

The point is not "Cline can browse". It is that it browses **as you**. It opens your admin dashboard already signed in, reads the 2FA code from your Gmail, already signed in, and fills the form on the page you point it to. Nothing to re-authenticate, because it is your authenticated browser.

And when it hits something only you can decide - a choice between three accounts - `browser_ask_user` stops, asks you on your own screen, and carries on in the same tab. For a 2FA code or a password, `browser_fill_secret` (from 1.38) has you type it in the extension's popup, and the agent never sees it. A CAPTCHA it cannot clear, the agent asks you to solve. If its dialog covers the page, press Skip, solve the CAPTCHA in the tab, and tell the agent.

## Frequently asked questions

**Does this work with Cline's CLI as well as the VS Code extension?**
Yes. The current extension (checked in 4.1.30) and the CLI read the same file, `~/.cline/data/settings/cline_mcp_settings.json`, so one entry covers both. If **Configure MCP Servers** opens a different file, your extension is an older one: add the block to the file the button opens.

**Do I need to restart VS Code?**
No. Cline watches the config file and restarts the server that changed.

**Can I run this alongside other MCP servers?**
Yes. We have not found a documented limit on servers or tools in Cline. Be aware that many servers at once fill the model's context with tool definitions, which is a general MCP cost rather than a Cline one.

**Why does the extension show nothing after step 3?**
The server only takes a port the first time real work arrives. Ask Cline to take a screenshot and the badge appears.
