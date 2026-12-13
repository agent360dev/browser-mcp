---
seo_title: Install Browser MCP for Claude Desktop
meta_description: Register Browser MCP with Claude Desktop using one terminal command, then pair it with your Chrome extension.
---

# Install for Claude Desktop

**Connect Claude Desktop to your real, signed-in Chrome.** Browser MCP needs both a Chrome extension and a local MCP server. One terminal command registers the server; you still install the extension and complete the first pairing.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version), plus Claude Desktop opened at least once so its configuration folder already exists. These instructions use the CLI registration included from Browser MCP 1.36.

## 1. Install the Chrome extension

Install [Agent360 Browser MCP from the Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl) and enable it in Chrome.

## 2. Register the server with one command

Run this in a terminal:

```bash
npx @agent360/browser-mcp install --skip-extension
```

The `--skip-extension` flag skips copying unpacked extension files because you installed the store extension. The installer registers Browser MCP with every supported client it finds, including Claude Desktop.

For Claude Desktop it adds `browser-mcp` to `mcpServers` in `claude_desktop_config.json`:

| System | Configuration file |
|---|---|
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows | `%APPDATA%\Claude\claude_desktop_config.json` |

The installer preserves other settings and leaves an existing `browser-mcp` entry as it is. If Claude's configuration folder does not exist, it skips registration. Open Claude Desktop once and run the command again. If it reports an unreadable configuration, correct that file before retrying.

## 3. Quit and reopen Claude Desktop

Fully quit the app and reopen it so it reads the updated configuration. The server entry launches `npx` with the argument `@agent360/browser-mcp@latest`.

If Claude reports that it cannot find `npx`, make sure Node.js is installed and available to the desktop app. You can also use the full path to `npx` as the entry's `command` in Claude's configuration, keeping the same argument:

```json
{
  "mcpServers": {
    "browser-mcp": {
      "command": "npx",
      "args": ["@agent360/browser-mcp@latest"]
    }
  }
}
```

Merge that entry into your existing file rather than replacing your other settings.

## 4. Pair and check the connection

Ask Claude Desktop:

> Open example.com and take a screenshot.

With extension 1.35 or newer, the first call gives you a one-time pairing code. Click the extension icon, paste the code within 10 minutes and press **Pair**, then ask again. Pairing is once per Chrome profile. The icon shows **PAIR** until you pair; a green badge appears when an agent uses the browser. No badge before the first browser call is normal.

You get an image back after pairing. If the connection fails, use [Troubleshooting](/docs/troubleshooting/).

## Without the Chrome Web Store

Run the installer without the flag:

```bash
npx @agent360/browser-mcp install
```

It copies extension files to `~/.browser-mcp/extension` and registers the server. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select that folder. Then quit and reopen Claude Desktop and complete step 4.
