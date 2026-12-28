---
seo_title: Install Browser MCP for the ChatGPT Desktop App
meta_description: Register Browser MCP for a Codex or Work thread in the ChatGPT desktop app and set the tool timeout before pairing with Chrome.
---

# Install for the ChatGPT desktop app

**Use the ChatGPT desktop app (Codex or Work thread), not ChatGPT on the web.** Browser MCP runs locally over stdio. The web connection uses remote SSE/HTTP servers and cannot launch this local stdio server from your configuration file.

**You need:** Chrome, and Node.js 20 or newer for `npx` (`node -v` shows your version), plus the desktop app with MCP server settings. Open the app and start a Codex or Work thread before installing. The automatic registration described here is included from Browser MCP 1.38.

Last run: not yet

## 1. Install the Chrome extension

Install [Agent360 Browser MCP from the Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl) and enable it in Chrome.

## 2. Register the server with one command

Run this in a terminal:

```bash
npx @agent360/browser-mcp install --skip-extension
```

The `--skip-extension` flag skips copying unpacked extension files. The installer registers the server with every supported client it finds.

If the `codex` command is available, the installer uses its MCP registration command. Otherwise, it adds a server entry to `~/.codex/config.toml`, or to `config.toml` inside `CODEX_HOME` if that environment variable is set. The ChatGPT desktop app and Codex share this configuration.

The configuration folder must already exist; the installer does not create it. It appends the entry, preserves the existing contents and leaves an existing `browser-mcp` entry as it is. If it cannot safely read or write the file, it prints manual setup instructions.

If automatic registration was skipped, open **Settings → MCP servers → Add server**, name it `browser-mcp` and choose **STDIO**. Put `npx` in **Command to launch** and `@agent360/browser-mcp@latest` in **Arguments** as separate fields. Save the entry.

## 3. Set the timeouts and restart

From 1.38, the installer sets both timeouts in a new entry. `codex mcp add` on its own does not, and the installer leaves an older entry as it is. In those cases, open `~/.codex/config.toml` (or `config.toml` in `CODEX_HOME`) and add `tool_timeout_sec = 180` and `startup_timeout_sec = 60` inside the existing `[mcp_servers.browser-mcp]` table. Do not create a second table with that name. With the default command and argument, the completed table looks like this:

```toml
[mcp_servers.browser-mcp]
command = "npx"
args = ["@agent360/browser-mcp@latest"]
tool_timeout_sec = 180
startup_timeout_sec = 60
```

The client's default is 60 seconds per tool call. Browser MCP's `browser_ask_user` allows 120 seconds for your response plus 5 seconds for the reply, so the server waits up to 125 seconds by default. A 180-second client timeout lets that interaction finish instead of being interrupted at 60 seconds. A server gets 10 seconds to start by default, and the first `npx` start can take longer, hence `startup_timeout_sec = 60`.

[OpenAI's MCP documentation](https://learn.chatgpt.com/docs/extend/mcp) describes the shared configuration, STDIO setup and timeout setting.

Restart the app's MCP server or quit and reopen the desktop app. In the thread's composer, type `/mcp` to check that `browser-mcp` is listed.

## 4. Pair and check the connection

In a Codex or Work thread, ask:

> Open example.com and take a screenshot.

From 1.35.1 the extension and the server pair by themselves when they run on the same computer, so there is no code to type. A one-time code is only the fallback (for example with WSL, a container, a browser in a folder the server does not know, or while one half is still at 1.35.0): click the extension icon, paste the code within 10 minutes and press **Pair**, then ask again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP). If there is a code, the icon shows **PAIR** until you pair; a green badge appears when an agent uses the browser. No badge before the first browser call is normal.

You get an image back once the two are paired. If `browser-mcp` is missing, check the installer's output and the configuration file used by this desktop session. If the app cannot find `npx`, make Node.js available to the app or use the full path to `npx` as `command`, keeping the same argument. See [Troubleshooting](/docs/troubleshooting/) for connection failures.

## Without the Chrome Web Store

Run the installer without the flag:

```bash
npx @agent360/browser-mcp install
```

It copies extension files to `~/.browser-mcp/extension` and registers the server. In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select that folder. Then set the timeout, restart the desktop app and complete step 4.
