---
name: get-started
description: Set up Browser MCP after installing the plugin - make sure the Chrome extension is installed and connected, then run one test.
---

Browser MCP is two halves, and both are needed: the MCP server this plugin starts, and the Agent360 Browser MCP
extension in Google Chrome. The plugin cannot install the extension; the user does that once.

1. Ask the user to install the extension from the Chrome Web Store and keep Chrome open:
   https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl
2. When they say it is installed, open example.com with `browser_navigate` and take a screenshot with
   `browser_screenshot`. Show them the screenshot.
3. If the answer is `pairing-needed` with a code, show the user the code and ask them to click the extension icon (it
   shows PAIR), paste the code within 10 minutes and press **Pair**. Then run step 2 again. This happens once per Chrome
   profile.
4. If the browser tools say the extension is not connected, ask the user to check that Chrome is running and the
   extension is enabled at chrome://extensions, then try step 2 once more. If it still fails, point them to
   https://browsermcp.dev/docs/troubleshooting/ instead of retrying.
5. When the screenshot works, tell the user that setup is done and suggest one task on a site they are already
   signed in to.
