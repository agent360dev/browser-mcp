---
name: get-started
description: Set up Browser MCP after installing the plugin - make sure the Chrome extension is installed and connected, then run one test.
---

Browser MCP needs both the MCP server and the Agent360 Browser MCP extension in Google Chrome.

If the plugin is active or the server is already registered, go straight to step 1. If your AI client still needs
the server, ask them to run `npx -y @agent360/browser-mcp@1.35.1 install --skip-extension` to register it with a supported
client, then restart that client. For a client the installer does not find, use the install instructions at
https://browsermcp.dev/#install. The user installs the Chrome extension in step 1.

1. Ask the user to install the extension from the Chrome Web Store and keep Chrome open:
   https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl
2. When they say it is installed, open example.com with `browser_navigate` and take a screenshot with
   `browser_screenshot`. Show them the screenshot.
3. If the answer is `pairing-needed` with a code, show the user the code and ask them to click the extension icon (it
   shows PAIR), paste the code within 10 minutes and press **Pair**. Then run step 2 again. From 1.35.1 the two pair by
   themselves on the same computer, so this is only the fallback.
4. If the browser tools say the extension is not connected, ask the user to check that Chrome is running and the
   extension is enabled at chrome://extensions, then try step 2 once more. If it still fails, point them to
   https://browsermcp.dev/docs/troubleshooting/ instead of retrying.
5. When the screenshot works, tell the user that setup is done and suggest one task on a site they are already
   signed in to.
