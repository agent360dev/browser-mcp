# Agent360 Browser MCP

The browser tool that can stop and ask you. A 2FA code, a CAPTCHA, a choice only you can make: it asks on your own
screen, then carries on in the same signed-in Chrome.

## What this plugin runs

The plugin starts the Browser MCP server on your computer with `npx -y @agent360/browser-mcp@<version>`, pinned to one
release in `.mcp.json` and `mcp.json`. npx downloads that release from the npm registry the first time it runs. The
server talks to the Agent360 Browser MCP Chrome extension over 127.0.0.1, so the agent works in the Chrome you already
use. Up to 20 agents at once, each in its own colour-coded tab group.

The plugin does not install the Chrome extension. You add it once, and the server has nothing to drive until you do.

## Requirements

- Google Chrome with the Agent360 Browser MCP extension from the Chrome Web Store:
  https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl
- Node.js 20 or newer

## Examples

Three things to ask your agent once the extension is added and paired:

- "Open example.com and take a screenshot."
- "Open Gmail and tell me who sent my last 3 emails."
- "Go to my analytics dashboard, pull this month's numbers, and put them in a table."

## Install in Claude Code

Installed from a directory or marketplace listing, this folder starts the pinned release described above. The Claude Code
marketplace in this repository is a different plugin, in `plugin/`, which starts `@latest`. Inside Claude Code:

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

Restart Claude Code, then ask it to open example.com and take a screenshot.

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type.
A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): the extension icon shows
**PAIR**, so click it, paste the code within 10 minutes, press **Pair**, then ask again.

## Add the server by hand

In the ChatGPT desktop app: **Settings → MCP servers → Add server**, choose STDIO, set **Command to launch** to `npx` and
**Arguments** to `@agent360/browser-mcp@<version>`, with the version pinned in `mcp.json`.

## Links

- Website and docs: https://browsermcp.dev
- Privacy policy: https://browsermcp.dev/privacy
- What it can and cannot get past: https://browsermcp.dev/docs/capability-matrix/
- Troubleshooting: https://browsermcp.dev/docs/troubleshooting/
- Source and issues: https://github.com/agent360dev/browser-mcp

MIT License.
