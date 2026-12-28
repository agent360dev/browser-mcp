---
seo_title: Install Browser MCP for Claude Desktop
meta_description: Register Browser MCP with Claude Desktop using one terminal command, then pair it with your Chrome extension.
---

# Install for Claude Desktop

**Connect Claude Desktop to your real, signed-in Chrome.** Browser MCP needs both a Chrome extension and a local MCP server. One terminal command registers the server; you still install the extension and complete the first pairing.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version), plus Claude Desktop opened at least once so its configuration folder already exists. These instructions use the CLI registration included from Browser MCP 1.38.

Last run: not yet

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
| Linux | `$XDG_CONFIG_HOME/Claude/claude_desktop_config.json`, or `~/.config/Claude/claude_desktop_config.json` when that variable is not set |

The installer preserves other settings and leaves an existing `browser-mcp` entry as it is, with one exception: on Windows it adds the `APPDATA` variable to an entry with the same command and arguments when that is missing. If Claude's configuration folder does not exist, it skips registration. Open Claude Desktop once and run the command again. If it reports an unreadable configuration, correct that file before retrying.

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

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type. A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): click the extension icon, paste the code within 10 minutes and press **Pair**, then ask again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). If there is a code, the icon shows **PAIR** until you pair; a green badge appears when an agent uses the browser. No badge before the first browser call is normal.

You get an image back once the two are paired. If the connection fails, use [Troubleshooting](/docs/troubleshooting/).

## Saving and uploading files on a Mac

Claude Desktop on macOS starts servers in `/`, the root of the disk. Browser MCP uses files only inside the folder it is started in, and a root limits nothing, so from 1.38 uploads, downloads, PDFs, recordings and screenshots saved to a file are refused there. Everything else works, also the screenshots Claude shows you.

`npx @agent360/browser-mcp install` therefore gives the server a folder of its own on a Mac when it adds the entry below. It never rewrites a `browser-mcp` entry that is already there, not even one that is exactly `"command": "npx"` with `"args": ["@agent360/browser-mcp@latest"]`: nothing in the file says who wrote it. If yours is that plain `npx` entry, the installer says that it is registered, that files need a folder, and links to this section. To use files, replace the `browser-mcp` entry in `claude_desktop_config.json` with this one:

```json
{
  "mcpServers": {
    "browser-mcp": {
      "command": "/bin/sh",
      "args": ["-c", "mkdir -p \"$HOME/browser-mcp-files\" && cd \"$HOME/browser-mcp-files\" && exec npx @agent360/browser-mcp@latest"]
    }
  }
}
```

Quit Claude Desktop and open it again. Saved files land in the folder `browser-mcp-files` in your home folder, and a file you want uploaded goes there first.

## Without the Chrome Web Store

Run the installer without the flag:

```bash
npx @agent360/browser-mcp install
```

It copies extension files to `~/.browser-mcp/extension` and registers the server. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select that folder. Then quit and reopen Claude Desktop and complete step 4.
