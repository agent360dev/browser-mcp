# Agent360 Browser MCP

Browser MCP lets Claude drive the Chrome you are already signed into. Reach for it when a site needs your login, a 2FA code, or a CAPTCHA, and when the next step is a choice only you can make. The plugin starts a local MCP server with `npx -y @agent360/browser-mcp@latest`. That server talks to the Agent360 Browser MCP extension in Chrome on this computer.

The extension is a separate install from the Chrome Web Store. A plugin cannot install a Chrome extension, and the server does nothing in the browser until the extension is loaded.

What the tools read (page text, screenshots, and the result of a click or a filled field) comes back as tool results in the Claude conversation you started. The plugin itself makes no analytics call and does not send an account, a key, or a usage report to Agent360. There is no account to create.

Inside Claude Code:

```text
/plugin marketplace add agent360dev/browser-mcp
/plugin install browser-mcp
```

On Claude Code 2.1.275 or later, one line does both: `/plugin install browser-mcp --marketplace agent360dev/browser-mcp`

Then install the Chrome extension and ask Claude to open a page and take a screenshot. The same server is documented at https://browsermcp.dev.
