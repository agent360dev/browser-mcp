# The long version - install, step by step

The two steps in the [README](https://github.com/agent360dev/browser-mcp/blob/main/README.md#install) are the install. This is the same path with the store link, the file-picker, and the zip.

> **Browser MCP is two halves and you need both:** a **Chrome extension** (drives the browser) and a **local MCP server** (what your agent actually talks to). Installing only the extension - e.g. straight from the Chrome Web Store - leaves it stuck on *"Not connected"*, because there is no server for it to reach. Chrome cannot install the server, and npm cannot install the extension. Hence two steps.

### Step 1: Add the extension from the Chrome Web Store

[**Install the extension from the Chrome Web Store →**](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl) - one click, no Developer mode toggle. Chrome downloads approved updates; a running version 1.34 or newer activates them when idle; [update details](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated).

No store, or you want to load the files yourself? Use the [unpacked install](#alternative-unpacked-install-developer-mode) below instead of this step.

### Step 2: Register the MCP server with Claude Code

```bash
claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest
```

That is Claude Code's own MCP command, so the entry lands in the config Claude Code actually reads. `--scope user` makes it available in every project. (For Cursor / VS Code / Codex, use that client's own MCP config instead - see [browsermcp.dev/docs](https://browsermcp.dev/docs/install-claude-code/).)

Skip this step and the extension icon will sit on **"Not connected"** forever - that is the symptom of a missing MCP server, not a broken extension.

Then **restart Claude Code** so it picks up the new MCP server. That's it. The Browser MCP icon will appear in your toolbar, and 51 browser tools are now available in Claude Code. The extension and the server pair by themselves on the same computer. If your agent gives you a one-time code instead, click the icon, paste the code within 10 minutes, press **Pair**, then ask again. Can't see the icon? Chrome hides new extensions behind the puzzle-piece button in its toolbar: open it and pin the icon (the pin button next to Browser MCP).

### Alternative: Unpacked install (Developer mode)

Instead of the store in Step 1. Chrome won't let extensions install themselves from npm - you load it manually one time. For **updates**, a newer npm package refreshes an existing `~/.browser-mcp/extension/` at server startup and requests a reload on a usable connection. Chrome must be loading that folder. For a manual zip or another folder, extract the new files into the loaded folder and reload the extension. See [Keeping it updated](https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated) for the manual npm steps.

First get the extension files onto disk:

```bash
npx @agent360/browser-mcp install
```

It copies the extension to `~/.browser-mcp/extension/` and **prints that path in the terminal - copy it.** (It also registers the server with Claude Code, Codex, VS Code and Cursor if it finds them, and from 1.37 also with the ChatGPT desktop app (without `codex` on the PATH, only when the folder `$CODEX_HOME` or `~/.codex` exists) and Claude Desktop.) Then load it in Chrome:

1. **Open Chrome** and type `chrome://extensions` in the address bar
2. **Toggle "Developer mode"** ON (top right corner)
3. **Click "Load unpacked"** (top left, next to "Pack extension")
4. **Navigate to `~/.browser-mcp/extension/`** and click "Select"
   - On Mac: Press `Cmd+Shift+G` in the file picker, paste `~/.browser-mcp/extension/`, press Enter
   - On Windows: Paste `%USERPROFILE%\.browser-mcp\extension\` in the address bar (Windows is not yet verified: our automated tests run there, but some are skipped)
   - On Linux: Type `~/.browser-mcp/extension/` in the path field

Then restart Claude Code, as in Step 2.

### Alternative: Manual extension zip

Download only the extension directly. The server still needs Node.js and npm:

1. [Download the extension zip](https://github.com/agent360dev/browser-mcp/releases/latest) (`agent360-browser-mcp-<version>.zip`) from the latest GitHub release
2. Unzip the file (anywhere - e.g. `~/Downloads/browser-mcp-extension/`)
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and select the unzipped folder. Skip the `npx` command in the unpacked instructions above.
4. Register the server - run `claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest`, or add this to `~/.claude.json` by hand:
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

### Alternative: Claude Code plugin

**This replaces Step 2 only - you still need the extension from Step 1 or the [unpacked install](#alternative-unpacked-install-developer-mode).**

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

Run both lines inside Claude Code, then restart it. The plugin starts the same server with `npx @agent360/browser-mcp@latest`.
