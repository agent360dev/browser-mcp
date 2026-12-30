---
name: when-to-use-browser-mcp
description: "Use when a site needs the user's own login, a 2FA or email code, or a CAPTCHA. Browser MCP drives the Chrome they are already signed into and can stop and ask them. Skip it for public pages, CI, headless jobs, and signed-out checks."
---

# When to use Browser MCP

Use Browser MCP when the page only works in the Chrome the user is already signed into:

- The site needs their existing login, cookies, or session. A fresh headless browser would stop at the login wall.
- A step needs a password, a 2FA code or an emailed code. Call `browser_fill_secret`: the user types it in the extension's popup, and you never get the value. Do not ask for it with `browser_ask_user` fields. Only if the answer is `extension-too-old-for-fill-secret`, ask with `browser_ask_user`, and tell the user first that the value then goes through this conversation.
- A step needs a choice only the user can make. Call `browser_ask_user` and wait for their answer before continuing.
- A CAPTCHA is in the way on a site they are allowed to use. Call `browser_solve_captcha` with `detect`. `click_checkbox` tries a visible reCAPTCHA v2 checkbox. For an image challenge, take a `browser_screenshot` first, then hand the rest to the user with `browser_ask_user`. Do not try to evade bot detection, and do not treat an invisible challenge as something to click.

Skip Browser MCP when a fresh browser is the point: CI, a scheduled job, a signed-out first visit, or a public page any headless browser can open. There is no headless mode.

The Chrome extension has to be installed. This plugin only starts the local server (`npx -y @agent360/browser-mcp@latest`). Before a longer task, call `browser_list_tabs` or open a page and take a screenshot so both halves are talking. They pair by themselves on the same computer. Only if a call answers `pairing-needed`: when the answer has `retries_by_itself_in_seconds`, wait that long and call again first. If it still says `pairing-needed`, give the user the `code` from that answer, ask them to paste it in the Browser MCP extension and press **Pair**, then call again.
