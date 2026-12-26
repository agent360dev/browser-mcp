// KILDE: tvillingens vaerktoejsnavne laest 19/9-2026 ud af den udgivne pakke `@browsermcp/mcp@0.1.3` (npm pack + grep i dist/) og genlaest 13/11-2026: 0.1.3 har 13 browser_*-navne, 2.0.0 har 0 og ét vaerktoej `browser`, 2.5.0 definerer 30 kommandoer + `help` (dist/daemon.js; genoptalt 2026-11-22, 2.5.0 stadig npm latest). Vores 51 fra `mcp-server/tools.js` (browser_snapshot kom med 1.37: otte navne er nu ens). Hentninger (6.-12. nov.), issues (search-API, is:issue) og commit-datoer (hele /commits-listen: sidste foer hullet 9db12f2 24/4-2025, foerste efter 43bcd1d 27/10-2026) genmaalt 13/11-2026. ⛔ Ingen relative tider - skriv datoparret. ⚠️ browser_go_back, browser_go_forward og browser_drag findes IKKE hos os - det staar paa siden, fordi en migrationsside der skjuler et hul er en faelde.

# Moving from browsermcp.io

*Suggested URL: `/migrate/from-browsermcp-io` · Suggested title tag: "Migrate from browsermcp.io to Browser MCP by Agent360 (2026)" · Suggested meta description: "Same idea, different package. Eight of thirteen tools have the same name. Here is the config diff, the two that are renamed, and the three we do not have." · Last verified: December 22, 2026*

---

**Short answer:** start by changing one line in your config. If your prompts were written for their `0.1.3`, eight of its thirteen tool names are identical here, two have a different name, and three do not exist here. That last list is the reason to read on before you switch.

## Why you might be here

`@browsermcp/mcp`'s public GitHub repo went eighteen months without a commit - 24 April 2025 to 27 October 2026 - and it has shipped six npm versions since, `2.0.0` on 26 October to `2.5.0` on 12 November 2026. It got 21,542 npm downloads in the week of 15-21 December 2026, and its tracker shows 7 open issues and 181 closed (measured 22 December 2026).

**Which version you are on changes this page.** The tool-name mapping below was measured against `0.1.3`, the version that stood through those eighteen months. `2.0.0` replaced those thirteen tools with a single tool called `browser` that takes command lines (30 commands in `2.5.0`, counted 22 December 2026), and every 2.x since keeps that shape. So if `npx @browsermcp/mcp@latest` has already upgraded you, none of the old names exist on their side any more, and your prompts need rewriting whichever way you go.

If it does what you need, **there is no reason to switch.** A tool that works for you, with your habits around it, is worth more than a newer one. This page is for the case where you would rather move than rewrite, or need something theirs does not do.

## The config change

Everything else about MCP registration stays the same. Only the package changes:

```diff
 {
   "mcpServers": {
     "browser-mcp": {
       "command": "npx",
-      "args": ["@browsermcp/mcp@latest"]
+      "args": ["-y", "@agent360/browser-mcp@latest"]
     }
   }
 }
```

You also need **our** Chrome extension - theirs will not talk to this server, and both of them wanting the debugger at once is its own kind of bad day. Remove theirs, or disable it: [Chrome Web Store](https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl).

## Checking it worked

```
You:     Open example.com and take a screenshot.

Claude:  [browser_navigate, then browser_screenshot]
         <image>
```

If you get an image back, the migration is done. If you get *"I don't have
browser access"*, the client is still holding the old server - restart it. If a one-time code comes back instead, paste it in the extension, press **Pair**, then say it again. The two codes are not interchangeable: browsermcp.io's extension 2.2.3 shows a six-digit code to compare before you click **Allow** (read in the published extension, 26 December 2026). Ours is a fallback code of 12 letters and digits that you paste into our extension and confirm with **Pair**. With an extension older than 1.35, the calls may still work, with a warning, until Chrome has updated it.

## Their `0.1.3` tool names: eight are identical

`browser_click` · `browser_hover` · `browser_navigate` · `browser_press_key` · `browser_screenshot` · `browser_select_option` · `browser_snapshot` · `browser_wait`

The names match, but four of the eight take different arguments: our `browser_click`, `browser_hover` and `browser_select_option` take a CSS `selector` (and `option` rather than `values`) instead of a snapshot `ref`, and our `browser_wait` waits for a selector rather than a number of seconds, so a call like `{"time": 1}` fails here. And our `browser_snapshot` (from 1.37) answers with a CSS `selector` for each element where theirs answers with a `ref`, so a prompt that passes a `ref` on has to pass the selector instead. Check each call before you switch.

## Two have a different name

| Theirs | Ours | Note |
|---|---|---|
| `browser_type` | `browser_fill` | Same job. Ours reads the field back afterwards and tells you if the framework did not hear it |
| `browser_get_console_logs` | `browser_console_logs` | Just the name |

## Three of theirs do not exist here

**`browser_go_back`, `browser_go_forward`, `browser_drag`.**

We do not have them. If your flow depends on browser history navigation or dragging, you will have to work around it - `browser_execute_script` can run `history.back()`, and drag has no equivalent. That is a real gap, not a rephrasing, and you should know it before you move rather than after.

## What you get that is not in their thirteen

The useful half of the difference is not the tools with matching names. It is the 41 that have no counterpart: `browser_ask_user` (it stops and asks you a question, then carries on in the same tab), `browser_solve_captcha`, `browser_upload_file`, `browser_extract_token`, `browser_set_cookies`, `browser_wait_for_network`, `browser_list_frames` and `browser_select_frame` for cross-origin iframes, and twenty concurrent sessions each in its own colour-coded tab group.

And one difference that does not show up in a tool list: since 1.29.2 these tools measure whether the page actually received the action, rather than trusting that Chrome accepted the command. Nine of them used to answer yes when nothing had happened. [The whole story is written up here](/learn/tools-that-lie/), including the parts that went badly.

## Frequently asked questions

**Are these the same project?**
No. Two teams, two GitHub organisations, two npm packages, two Chrome extensions. The name overlap is a coincidence, not a fork.

**Can I run both at once?**
You can install both. We have not tested them on the same tab, and two browser tools in one AI app give the model two ways to do the same thing, so most people should pick one.

**Will my existing prompts break?**
Where they name `browser_type`, `browser_get_console_logs` or one of the three we do not have, and where they call `browser_click`, `browser_hover`, `browser_select_option` or `browser_wait` with their arguments (a snapshot `ref`, `values`, or a number of seconds), or pass on a `ref` from their `browser_snapshot`: ours answers with selectors.

**Is it a drop-in replacement?**
No. Eight tool names match, but four of them take different arguments, and our `browser_snapshot` answers with selectors where theirs answers with a `ref`: ours take a CSS selector instead of a snapshot `ref`, and our `browser_wait` waits for a selector rather than a number of seconds. We would rather say "close, and here is the list" than "yes".
