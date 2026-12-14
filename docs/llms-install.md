# Browser MCP - AI-assisted install guide

This file is written for an AI assistant (e.g. Cline) setting up **Browser MCP by Agent360**.
Follow it top to bottom. There are **two steps only a human can do** - loading the Chrome
extension, and from 1.35 pasting a one-time pairing code into it - and both are called out
clearly. Do not claim the setup is finished until both are confirmed.

## What this server needs to work

Browser MCP has **two parts** that must both be present:

1. **The MCP server** (`@agent360/browser-mcp`, npm, stdio) - you can configure this.
2. **A Chrome extension** - this is what actually drives the user's real, logged-in Chrome.
   Chrome does not allow an extension to install itself from npm, so **a human loads it once.**

The server will start and list its 47 tools without the extension, but the tools only *do*
anything once the extension is loaded **and Chrome is running**. Tell the user this plainly.

## Step 1 - register the MCP server with the client

Either use the client's own MCP-registration command below, or run
`npx @agent360/browser-mcp install`, which registers with Claude Code, Codex and VS Code through their own commands and with
Cursor through its config file (from 1.36 also the ChatGPT desktop app and Claude Desktop), and leaves clients you do not have alone.

Claude Code:

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

OpenAI Codex:

```bash
codex mcp add browser-mcp -- npx @agent360/browser-mcp@latest
```

The ChatGPT desktop app reads the same `~/.codex/config.toml` as Codex, so that command covers it too. Without the
`codex` command, `npx @agent360/browser-mcp install` (from 1.36) writes the same `[mcp_servers.browser-mcp]` entry into that file
when the folder exists; or the user adds it in the app: Settings → MCP servers → Add server, STDIO, Command to launch
`npx`, argument `@agent360/browser-mcp@latest`.

**VS Code** - hand the user this link instead of editing a file; VS Code opens and asks them to confirm:

```
vscode:mcp/install?%7B%22name%22%3A%22browser-mcp%22%2C%22type%22%3A%22stdio%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40agent360%2Fbrowser-mcp%40latest%22%5D%7D
```

**Trae** - same idea, their own format:

```
trae://trae.ai-ide/mcp-import?type=stdio&name=browser-mcp&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsIkBhZ2VudDM2MC9icm93c2VyLW1jcEBsYXRlc3QiXX0%3D
```

Most other clients (Cursor, Windsurf, Cline, Claude Desktop and others) take this JSON in their MCP config. Zed puts the same entry under `context_servers` (https://browsermcp.dev/docs/install-zed/), and opencode under `mcp` with `command` as an array (https://browsermcp.dev/docs/install-opencode/):

```json
{
  "mcpServers": {
    "browser-mcp": { "command": "npx", "args": ["@agent360/browser-mcp@latest"] }
  }
}
```

**Do not guess where that file lives.** Each client keeps it somewhere different, and the exact
path is on that client's own page. Open the one that matches the client you are running in and
follow it:

| Client | Page |
|---|---|
| Cursor | https://browsermcp.dev/docs/install-cursor/ |
| Windsurf | https://browsermcp.dev/docs/install-windsurf/ |
| Cline | https://browsermcp.dev/docs/install-cline/ |
| Continue.dev | https://browsermcp.dev/docs/install-continue/ |
| GitHub Copilot | https://browsermcp.dev/docs/install-copilot/ |
| Gemini CLI | https://browsermcp.dev/docs/install-gemini-cli/ |
| Kiro | https://browsermcp.dev/docs/install-kiro/ |
| opencode | https://browsermcp.dev/docs/install-opencode/ |
| Zed | https://browsermcp.dev/docs/install-zed/ |
| ZCode | https://browsermcp.dev/docs/install-zcode/ |
| VS Code | https://browsermcp.dev/docs/install-vscode/ |
| Codex | https://browsermcp.dev/docs/install-codex/ |
| Trae | https://browsermcp.dev/docs/install-trae/ |
| Claude Code | https://browsermcp.dev/docs/install-claude-code/ |

If you cannot open URLs at all, run `npx @agent360/browser-mcp install` instead: it registers with
Claude Code, Codex and VS Code through their own commands and with Cursor through its
config file (from 1.36 also the ChatGPT desktop app and Claude Desktop), and leaves the rest alone.

Keep the `@latest`: it is what makes the server self-update on each run.

**Do not set `BROWSER_MCP_TOKEN`.** The server ignores it. Pairing (from 1.35) needs no setting:
see Step 3.

## Step 2 - the Chrome extension (HUMAN action required)

Present **both** options to the user and let them choose. Option A uses the store update path; recommend it.
See [Keeping it updated](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated) for delivery and activation conditions.

**Option A - Chrome Web Store (recommended, closest to one-click):**
1. Install from the Chrome Web Store:
   https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl
2. No Developer mode needed. Chrome downloads approved updates; a running version 1.34 or newer activates them when idle. Older installed versions must first reach 1.34; a reload or Chrome restart can activate an already downloaded update.

**Option B - load unpacked (no Chrome Web Store):**
1. Run `npx @agent360/browser-mcp install` to copy the extension files to
   `~/.browser-mcp/extension/`. It also registers the server; if Step 1 already did that, the
   second registration is harmless.
2. Open `chrome://extensions`, toggle **Developer mode** ON (top right).
3. Click **Load unpacked** and select `~/.browser-mcp/extension/`. On server startup, a newer npm package refreshes this folder and requests a reload on a usable connection. Chrome must be loading this folder; for a manual zip or another folder, extract the new files there and reload the extension.

You (the AI) **cannot** perform Step 2 - it requires the user to act in their browser. Ask the
user to confirm they have completed it before proceeding.

## Step 3 - verify

Ask the user to make sure **Chrome is open**, then call `browser_list_tabs`. A successful
response (even with an empty tab list) means the server and extension are connected.

**Pairing (HUMAN action required, with extension 1.35 or newer, once per Chrome profile).** The first call answers
`pairing-needed` with a one-time `code`. Tell the user to open the Browser MCP extension (its icon
in the Chrome toolbar), paste the code and press **Pair**. The code works once, for 10 minutes, and
asking again before then gives the same code. When the user has pasted it, call `browser_list_tabs`
again. If the answer instead carries a warning that the extension is older than this server and cannot
pair yet, the calls still work: Chrome activates a store update when it restarts (restarting Chrome, or Reload at chrome://extensions,
applies one it has already downloaded), and the code comes on the first call after that.

If it errors with "extension not connected", the extension is not loaded or Chrome is not running -
return to Step 2.

## Notes

- Runs on your machine: the extension talks to the local MCP server over a localhost WebSocket.
  Nothing is sent to Agent360; what the agent reads goes to your AI client, as with any tool.
- Full docs: https://browsermcp.dev · Troubleshooting: https://browsermcp.dev/docs/troubleshooting/
