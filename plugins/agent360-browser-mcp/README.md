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

## Install in Claude Code

Claude Code installs the plugin in `plugin/` of this repository, which starts `@latest`. Inside Claude Code:

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

Restart Claude Code, then ask it to open example.com and take a screenshot.

The first time with extension 1.35 or newer, your agent gives you a one-time code instead and the extension icon shows
**PAIR**: click the icon, paste the code within 10 minutes, press **Pair**, then ask again. You do this once per Chrome
profile.

## Add the server by hand

In the ChatGPT desktop app: **Settings → MCP servers → Add server**, choose STDIO, set **Command to launch** to `npx` and
**Arguments** to `@agent360/browser-mcp@<version>`, with the version pinned in `mcp.json`.

## Links

- Website and docs: https://browsermcp.dev
- What it can and cannot get past: https://browsermcp.dev/docs/capability-matrix/
- Troubleshooting: https://browsermcp.dev/docs/troubleshooting/
- Source and issues: https://github.com/agent360dev/browser-mcp

MIT License.
