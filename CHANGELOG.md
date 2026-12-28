# Changelog

Browser MCP by Agent360 (`@agent360/browser-mcp` on npm, "Agent360 Browser MCP" in the Chrome Web Store).
Dates are when the version was published on GitHub. The full notes for each release are on the [releases page](https://github.com/agent360dev/browser-mcp/releases).

## 1.38.0 (2026-12-27)

**Known bugs fixed, and the tool texts are nearly a third shorter.**

- **Vivaldi: text for a background tab could land in the tab you were looking at, passwords included.** Vivaldi sends the debugger's keystrokes to the visible tab. Browser MCP now checks that the keys arrive in the right tab before it types, and refuses with `sent: false` if they don't (or `maybe_landed: true` if they stop arriving while it types). That also holds right after the extension has started and when two calls run at once in the same tab. If you have just switched tabs, the first call that types in a hidden tab can take about a second. A tab switch at the moment it types can still slip through. Versions up to 1.35.1 are affected. Vivaldi is still not a supported browser.
- **Dialogs:** a call on a tab with an open dialog answers within seconds and says what was sent. A confirm is never accepted without an action. Closing a tab that waits at "Leave site?" answers `dialog-open` instead of trying again, and closing a partition keeps it open (`partition-not-closed`) while a tab may still be open.
- **Filling, lists and clicks:** text goes only into the field that was asked for, lists also work in tabs that are not in front, and a click says what it hit.
- **Reading:** a page that never finishes loading can be read, and the console shows the content of Map, Set and DOM values.
- **Screenshots:** when Chrome gives no picture because its window is covered, the answer is `window-covered` again. In Chrome 159 it was a Chrome error after 20 seconds.
- **Screenshots:** a tab in the background that has been still for some seconds no longer leaves `browser_screenshot` without a picture while its window has focus. Measured in headless Chrome on Linux: 3 of 30 pictures never came in 1.35.1 (20 seconds each), 0 of 30 now.
- **New tabs:** in Opera, an empty tab you open yourself is no longer handed to the agent.
- **New tabs:** in Edge, a login popup now reaches the agent.
- **Opera:** when the browser puts a tab in no tab group, the answer says so instead of asking for another tab.
- **Runaway tabs in Opera:** the memory limit now also covers a tab the session opened itself when Opera made no tab group for it. A tab you opened yourself and the agent took over is never closed by the limit.
- **Closing a partition** leaves a tab the agent took over open and names it in `tabs_left_open`. With an older extension such a tab is closed as before, and the answer says so.
- **When you update:** tabs that are already open in an agent's session stay open when the session ends. Earlier versions did not store which of them the agent had opened itself.
- **Downloads:** the answer says only what was measured on disk.
- **Files, before you upgrade:** uploads, downloads, PDFs, recordings and screenshots with a `path` are refused when the server runs in the root of the file system (`/` or `C:\`), because a root limits nothing. Claude Desktop on macOS starts servers in `/`; [its page](https://browsermcp.dev/docs/install-claude-desktop/#saving-and-uploading-files-on-a-mac) shows how to give the server a folder of its own. Uploads also refuse key and credentials files by name: `.env`, `.env.*` (also `.env.example`), `.envrc`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.npmrc`, `.netrc`, and anything under `.ssh`, `.aws` or `.gnupg`.
- **Wrong arguments** are refused with an explanation before anything is sent. `tab_id` must be a whole number.
- **Keychain:** Replace answers `keychain-write-unverified`, because the new value cannot be confirmed without reading it.
- **Recording as single pictures:** `browser_recording` with `mode: "frames"` saves numbered JPEG files and `frames.jsonl` with Chrome's own timestamps in an empty or new folder. Chrome sends the next pictures only when a file is written. A tab that is not the active tab in its window gives none, and the answer says so. It needs extension 1.38.
- **Larger recordings:** `max_width` in `browser_recording` goes up to 1920 (default still 1280). The answer to `start` gives the size that is recorded, and a size Chrome cannot encode is refused with the reason.
- **Pairing** holds when several servers start at once.
- **Codex and ChatGPT:** `install` leaves an existing `browser-mcp` entry as it is (`codex mcp add` replaces it and drops your timeouts and environment variables), and a new entry waits 3 minutes for an answer, so you have time to type a code.
- **Claude Desktop on a Mac:** a new installation gets a folder of its own, `~/browser-mcp-files`, so uploads and downloads work. An entry that is already there is not changed.
- **Missing something?** After you have answered the cards about a star and about following along, the popup asks once what you are missing, with a link to write it as a wish on GitHub.
- **Fewer tokens:** the 51 tool definitions went from 81,927 to 55,995 characters, and answers are 18 percent shorter on our own test pages.


## 1.37.0

1.37.0 was not published on its own. Everything in it ships in 1.38.0.

**`browser_fill_secret`: the person types a password or a one-time code, and the agent never gets it.** The agent names a CSS selector and a
short reason. A card in the extension's popup (the toolbar button shows KEY; Browser MCP never opens the popup for you) shows the page's origin, the
field's name and the agent's reason, marked as the agent's own words. You type the value into a password box there and press Fill; the
extension writes it into that one field, and the agent gets `filled: true`, the field's name, the page's origin and a short note (`differs: true` if the page
changed the value), never the value ([test](test/godkend-login.test.mjs)).

- **What it keeps out:** the value goes from the popup to the field inside the extension. It is never sent to the server, never put in an
  answer, the action log, the feedback log or on disk, and the server only passes on a fixed list of answer fields.
- **What it does not stop:** an agent that wants the value. The page holds it until you leave the page, so tools outside Browser MCP
  (another browser agent, Computer MCP, any program running as you) can read it there.
- **Only your own page, only an editable text field:** a CSS selector (no text selector) for a text, password, email, phone, number,
  search or URL input in the top document. A field in a frame (3-D Secure, MitID), a disabled, read-only or hidden field, a button or a
  document that your agent's own JavaScript has run in (`browser_execute_script`, `browser_select_frame`) is refused.
  A tab that opened such a tab, or was opened by it, is refused as well until it is closed.
- **Reading is locked afterwards:** from the moment the card shows, for as long as the tab shows that document (it counts again when the
  same document comes back from the back/forward cache, and after the extension's service worker has restarted or the extension has been
  reloaded or updated), page text, pictures, scripts, network, console and date fields answer `tab-locked-for-secret`. Clicks and typing
  still work, but the answers of the tools that click, hover, fill or pick an option leave out the page's own text, and
  `field_text_hidden: true` says when something was left out ([test](test/godkend-login-runde3.test.mjs)). A test calls every method of the extension on
  the locked tab and fails if the value is in any answer ([test](test/godkend-login-feje.test.mjs)).
- **A reload or an update does not open the lock.** The lock and the mark for a document that your agent's own JavaScript has run in are kept
  as tab and document ids in `chrome.storage.local`, never a value. If the extension cannot read them back, every tab counts as locked
  until it can, and nothing stored is overwritten. A script that ran in a document the extension could not identify marks the tab until it
  closes, and the refusal says to close the tab and open the page in a new one ([test](test/godkend-login-runde3.test.mjs)).
- **The lock is looked at after the call as well.** A reading tool whose tab shows the locked document again by the time it answers (the
  person presses Back, or a script runs `history.back()`) answers `tab-locked-for-secret`, and nothing of its answer is passed on
  ([test](test/godkend-login-runde4.test.mjs)). So does a call whose tab has moved to another document by the time it answers, on a tab that
  has a locked document: the id of the tab's document is kept from before the call, so a locked document that came and went again while the
  call ran cannot slip through.
- **Recording:** a recording that was started on another document takes no picture while the tab shows the locked document, and throws away a
  picture taken while the tab changed document. `browser_recording` status says `waiting: "locked-for-secret"` meanwhile; the video holds
  its last picture.
- **`browser_click_xy` answers with less.** Its answer no longer carries a fingerprint of the page's fields (`landed`, `unknown` and
  `fallbackFired` remain): a six-digit code can be worked out of such a fingerprint.
- **No card while a recording runs in the tab:** the call is refused with `recording-active`, so a code field never lands in a video.
- **One card at a time:** it expires after 2 minutes, and after a refusal the next card waits 30 seconds. A refusal, an expiry, a closed
  tab, a navigation and a restart each answer with a fixed error code and no value. `browser_batch` cannot contain it.
- **No new Chrome permission.** The popup card needs only what the extension already asks for. The popup message is only accepted from
  the extension's own popup, never from a tab.
- **Server advice:** the startup instructions and `browser_ask_user` now point to `browser_fill_secret` for passwords and 2FA codes.
- **Needs extension 1.37 or newer;** with an older one the answer is `extension-too-old-for-fill-secret`.

**`browser_secret_to_keychain`: a key that a page shows goes into your macOS keychain, and the tool never puts it in an answer or a log.** The agent names a CSS
selector and a keychain name (`service`, `account`), never a value. The extension reads the element once. A card in the extension's popup
(the toolbar button shows KEY) shows the page's origin, the element's name, up to the first and last 4 characters (a value of 16 or more shows 4 at each end, a shorter one a quarter of it at each end, so never more than half), the keychain name
(`browser-mcp.<service>`) and whether an item with that name is already there. You press Save (Replace if it is) or Refuse. The value
then goes sealed to the server, which writes it with `security -i`, and the agent gets `saved: true` and the names
([test](test/gem-i-noeglering.test.mjs)).

- **The value goes one way only:** from the page into the extension's memory, sealed (AES-256-GCM, the session key of the pairing,
  bound to the command) from the extension's bridge page to the server, and into the keychain. A bridge that has no proven key sends nothing
  (`secret-needs-pairing`), and a value that is not sealed for this connection and this command is never saved. It is never in an answer,
  the action log or the feedback log. The agent gets the last 4 characters only for a value of 20 characters or more.
- **What it keeps out, and what it does not:** browser_secret_to_keychain never puts the value in its answer or its logs. `browser_snapshot` hides what looks like a key, so an agent that finds the element with it does not see the value; a key it does not recognize (for example one under 20 characters in a field, or one in the address or title of the page itself) can still stand there. An agent that reads the page with `browser_get_page_content` or a screenshot sees the key.
- **What it does not stop:** an agent that wants the value. It stays on the page until you leave it, and any program running as you, a terminal agent
  included, can read the keychain item.
- **Finding the key without reading it:** `browser_snapshot` lists an element whose own text looks like a key with `role: "secret"`, `sensitive: true` and a
  selector that `browser_click` and `browser_secret_to_keychain` resolve to that element, never the text. Every text the map hands out (a name, a label, a title, the text of
  a link, a value, an address, a selector) is looked at word by word: a word with the shape of a key (one word of 20 or more characters with letters and digits, or a known
  prefix) becomes `[hidden]`, a value with such a word is not read, an address with one in its path has no href, and a key written in groups is found by its letters and
  digits. This is a guess at what a key looks like: a key of under 20 characters with no known prefix, and a key in the page's own address or title, can still stand in
  the answer. An element that shows a key and has no role of its own counts toward a limit of 20 of its own, apart from the 200 things to act on, so a table of ids never
  pushes the buttons off the map. `browser_extract_token` and the startup instructions point to the map, and say that the keychain step exists on macOS only (elsewhere the
  person copies the key to where it is needed).
- **Only text that is shown:** a CSS selector (no text selector) for text, or a read-only or disabled field, in the top document. An
  editable field, an editable area, a password, one-time code or card field, a button, a frame and a document that your agent's own
  JavaScript has run in are refused before anything is shown.
  A tab that opened such a tab, or was opened by it, is refused as well until it is closed.
- **The keychain item:** the service name starts with `browser-mcp.`, `service` and `account` are 1 to 64 letters, digits, dots, hyphens
  or underscores (anything else is refused before it goes anywhere), and it is written without `-A` or `-T`; any program running as you can still read it. The
  value goes to `security -i` as hex on its standard input, never as an argument. An item that Browser MCP did not create is never replaced
  (`exists-not-ours`), and a write is only called saved when the item is found afterwards. macOS only (`unsupported-platform`).
- **Same card rules as `browser_fill_secret`:** one card at a time, 2 minutes, 30 seconds after a refusal, the tab locked for reading
  (`tab-locked-for-secret`), no card while a recording runs. `browser_batch` cannot contain it. No new Chrome permission.
- **A key pasted into a feedback report is masked** (`[key]`) before it is written to the log or put in the issue link.
- **Server advice:** the startup instructions and `browser_extract_token` now point to it for a key a page shows, and to `browser_snapshot` for finding the element
  (never `browser_get_page_content` or a screenshot of a page that shows a key). With an extension older than 1.37, `extension-too-old-for-keychain` and
  `extension-too-old-for-fill-secret` say what to do meanwhile: for a password, `browser_ask_user` with a password field and `browser_fill`, and the value then goes through the conversation.
- **Needs extension 1.37 or newer;** with an older one the answer is `extension-too-old-for-keychain`. The npm package ships the new
  module `noeglering.js`.

**A tab that grows out of hand is closed, and the agent is told.** Once a minute, while a session has tabs, Browser MCP reads how much memory the Chrome process of each of the session's own tabs uses (macOS: `footprint`, not `ps -o rss`, which showed 71-190 MB for processes that used 659-1177 MB when measured) and closes a tab that uses more than 4 GB; the next answer says which tab, how much and why, one line for each tab (the notes collect while the agent is quiet, so several lines can come at once). Chrome 159 runs its renderers as "Google Chrome Helper (Aperitif Renderer)", and the older "(Renderer)" is still recognised. On a Mac, nothing is closed when the tab's process is not known, when two processes could be the tab's, or when its memory cannot be read: the JavaScript heap is the gauge only where macOS's `footprint` does not exist (Linux, Windows), at 2 GB, and it does not count pictures or video. Only a tab that Chrome shows in the session's own tab group, or in a window the session opened itself with `eget_vindue`, is read, and that is checked again right before the tab is closed; a tab moved out of both the session's tab group and its own windows, and a tab where you cancelled Chrome's debugger bar, are left alone. A `footprint` reading gets 30 seconds, and each Browser MCP server runs them one at a time; if it does not answer in time, nothing is closed and a line in the log says so. If a process is still over the limit after a close, no more tabs are closed in it (the memory may belong to another tab), the note shows the address without any key-like part of the path and only the scheme of a `data:` or `blob:` address, and the extension's question is not written in the action log. The extension asks for no new permission ([test](test/fane-loft.test.mjs)). Needs extension 1.37 or newer: the guard asks the extension for each tab's CPU time (`tab_metrics`), and with an older extension it switches itself off for the session with one line on stderr. The npm package ships the new module `fane-loft.js`.

**`browser_snapshot`: a map of the page, with a selector for every element that works in `browser_click`.** The agent used to read the whole
page text and guess a selector. The tool lists what the page offers to act on (buttons, links, fields, checkboxes, tabs, menu items, file
fields): per element a `role`, a `name` and a `selector`. It does not change the page
([test](test/browser-snapshot.test.mjs)).

- **The selector is checked in the page:** it is looked up the way `browser_click` looks it up (the document first, then open shadow roots) and
  must reach that element. Two identical buttons get a path (`ul > li:nth-of-type(2) > button`); an element that no CSS selector can single out has
  `selector: null` and is counted in `no_selector`.
- **Only what is shown is listed.** An element with no box, `display: none` or `visibility: hidden` is not. A control with something over it says
  `covered: true`. A hidden checkbox with a visible label is listed through the label; a file field that is not shown has `hidden: true`.
- **`selector` maps one part of the page** (a CSS selector; a text selector, or one that matches nothing, is an error and never the whole page).
  It lists up to 200 controls and up to 20 standalone elements that show keys. If any are omitted, `truncated: true` and `total` give the full count.
- **Values:** the value of an ordinary field is shown, up to 100 characters. A password, one-time-code or card field has `sensitive: true` and its
  value is never read; the same goes for a field whose name, label or test id says it is a code, a PIN, a card, a key (not a keyword) or a password
  (also in a few other languages). A code typed one digit per box is hidden in every box, and so are three or more two-character number boxes
  in a row that have no names of their own, and a number box next to a box that says `one-time-code`; boxes that each stand in a container of
  their own, or one field that says nothing, are not recognised. Day, month, hour, minute, guests and quantity are shown. A value, a name, a link
  address or a selector that has the shape of a key is not handed out, whatever the field is called: the shapes are the ones the extension's network
  reader hides (a known key such as `sk_live_…` or `ghp_…`, a JWT, a `Bearer` or `Basic` header with its token, a password in an address, a long token after
  `/reset/`, `/verify/` or `/magic/`). What the extension's network reader hides is not handed out: every value, name, link address and selector the map keeps is
  given to that reader, so a `SECRET_KEY=…` line, a `password: …` line, a `?token=` in an address and the like are hidden as well. A name never carries the text that stands inside the field it names. A link's `href` and its selector have
  no query or fragment, and no key. A tab that `browser_fill_secret` or `browser_secret_to_keychain` has locked answers `tab-locked-for-secret`, and nothing is
  run in its page. The map does not count as the agent's own JavaScript, so a card for a secret can still be asked for afterwards.
- **An element that shows a key** (its own text is one word of 20 to 512 characters from `A-Z a-z 0-9 _ - . / + = :` with both letters and digits, or one that starts
  with a known key prefix such as `sk_live_`, `ghp_`, `xapp-`, `shpat_`, `AKIA`, `eyJ`, `pat-` or `glpat-`) is listed with `role: "secret"`, `sensitive: true` and a selector,
  its name taken from an associated label or an attribute on the element. A field whose value has that shape is
  `sensitive: true` with no value, also when it is read-only. A button or a link that shows a key keeps its role and is sensitive. A sentence, a word of letters only and a
  number are not keys. False hits are possible (a long id with digits): they cost a value, a name or a selector that is not shown.
- Snapshot names mask sensitive assignments in link and button text, and labels for key elements come from their own markup.
- When the snapshot or keychain tool cannot locate or use a key, the server directs the agent to ask the person to copy it.
- A key that the page splits over neighbouring elements is read whole from the element around them, or refused (`field-split`).
- **Needs extension 1.37 or newer.** The tool is 50th, and a few other descriptions were shortened to fit the size ceiling.

**The popup links to the store's reviews page.** The star hint in the popup has one more link, "Rate it", next to the GitHub star: it opens the extension's reviews page in the Chrome Web Store, in a new tab with `noopener`, and shows and hides with the star hint. No new permission ([test](test/rate-it-link.test.mjs)).

**`browser_download`: a file the page offers is saved into the working directory, in pieces, and never lies half-written at your path.** The agent
gives exactly one of a `selector` to click or a `url` to save (the way «Save link as» does) in the session's tab, a `path` inside the working directory and, to replace a file,
`overwrite: true` ([test](test/download-maaling.test.mjs)). The answer holds `path`, `filename`, `bytes`, `sha256`, `content_type` and `source`
(`response`, `data` or `blob`), never the file.

- **How the file travels:** the extension pauses the response with Chrome's own debugger, reads it in pieces of 1 MB and sends the pieces to the server,
  which hashes them and writes them to a hidden `.part` file next to `path`. When the extension says the whole file has arrived and the byte count
  matches, the server moves the file to `path`. The bytes are also compared with `Content-Length` (`download-incomplete` when they differ). A chunked
  or compressed response cannot be compared: the answer says `length_checked: false`, and such a file never replaces an existing one (`length-unknown`). On failure the server removes the half file if it can still find it at the original location. If the server is slower than the file comes in, the
  extension waits at 4 MB queued, so memory does not grow with the size of the file. A file is at most 100 MB.
- **What is saved:** with `url`, the final answer of the address (after redirects), whatever its type: a PDF, an image, JSON, text or a page. With
  `selector`, a file the click opens in the tab (a 2xx answer to the tab's own navigation that is not a page: a PDF, an image, JSON, text, XML) is saved
  as a person would save it from Chrome's viewer, and so is an attachment, a type Chrome does not show, or the answer to a click on an `<a download>`.
  A click that ends in a page is a navigation, and the answer is `no-download`. 204, 205 and error statuses are never saved, and a 206 only
  when it holds the whole file (otherwise `download-incomplete`). An error in another frame of the page, an ad for example, does not end the download. `data:` and
  `blob:` links are read too (a blob in slices of 1 MB, never whole); Chrome also saves its own copy of those in its download folder.
- **What it cannot take, and says so:** a download that the page opens in a new tab (`download-new-tab`) and one that Chrome starts without pausing
  it (`download-not-captured`) stay with Chrome. A file over 100 MB (`download-too-large`) with a known length is left to Chrome, which saves it or
  shows it in the tab; with no length given, the download is stopped at 100 MB and this tool keeps nothing. A blob that the page revoked is `blob-revoked`.
- **Safe paths, as for `browser_pdf` and `browser_recording`:** the path stays inside the working directory (also through links), an existing file is
  only replaced with `overwrite: true`, and the name the server or the link suggests is made safe (no folders, no control characters) and only
  reported, never used as a path. The server keeps 512 MB of the disk free.
- **A locked tab is not read:** a tab that `browser_fill_secret` or `browser_secret_to_keychain` has locked answers `tab-locked-for-secret`, as the
  other reading tools do, and nothing is clicked or loaded in it. One download at a time.
- **No new Chrome permission.** Chrome's `Fetch` domain is used by this tool only, so nothing else in the extension can switch it off under a download;
  if the extension is restarted while one is armed, it is switched off at start.
- Downloads refuse paths for keys, credentials and startup files, including through directory links, and for git, git hook, coding agent and editor
  settings that run code. The path rules for a recording are checked before any folder is made.
- Link downloads match the clicked anchor's response or the main frame. The anchor lookup finishes before Fetch interception starts.
- Failed downloads clean up empty folders created for that download.
- A successful download in `browser_batch` shows the saved path, byte count and SHA-256.
- Download refusal notes describe what this tool saved. The large `data:` note also identifies Chrome's copy.
- **Not measured:** a response with `Content-Encoding` or an unknown length, several downloads in one tab at once, and a service worker that Chrome
  stops while a file comes in.
- **Needs extension 1.37 or newer;** with an older one the answer is `extension-too-old-for-download`. The tool is 51st, and a few other descriptions
  were shortened to fit the size ceiling. Limits, caps and safety rules are unchanged; some explanations were dropped: batch's lines on
  `isError` and on where the stopping step's full answer is, select_option's note that a page change does not prove the selection, partition's note that numbering starts at p1 again
  after a restart, and what about's `intent` values mean.

**Browser MCP can start Chrome for you when it is closed: a setting, off by default (macOS).** An agent that calls while Chrome is not running used to get "Chrome extension not connected after 5 retries". With `BROWSER_MCP_START_CHROME=1` the server starts Chrome once at that point (`open -g -a "Google Chrome"`, plus `--args --profile-directory=<folder>` when `BROWSER_MCP_CHROME_PROFILE_DIR` names the profile folder, for example `Profile 1`) and waits for the extension with the retries the call already has. It never starts anything while Chrome's own process is running (a headless Chrome that another program started, a Chrome Helper and Chrome for Testing do not count), so `profile-not-connected` is unchanged; it makes at most one attempt a minute for each server process, never uses a shell, and starts nothing on Windows or Linux. An invalid profile folder name is refused with a line on stderr and nothing starts. It does not start Chrome while `BROWSER_MCP_PROFILE` is set. Whether Chrome stays behind the windows you are working in when it starts is not measured, which is why it is a setting. While the setting is off, the "not connected" answer carries one line that says it exists ([test](test/chrome-start.test.mjs)).

**A plugin folder for Cursor and Agent Plugins clients.** `plugins/agent360-browser-mcp/` starts the same server with
`npx -y @agent360/browser-mcp@<version>`, pinned to a published release instead of `@latest`, next to the manifests each format
reads, and `.cursor-plugin/marketplace.json` lists it. Claude Code keeps the plugin from 1.35 (`/plugin marketplace add
agent360dev/browser-mcp`, then `/plugin install browser-mcp`), which starts `@latest`. The release script raises the plugin's versions and the pin only
after npm has the release (`--plugin-pin`, merged in a pull request of its own), and `--prepare` and `--ship` stop while the
folder's pin is not on npm. A test fails when the five files disagree or run ahead of `mcp-server/package.json`.

**`npx @agent360/browser-mcp install` registers with Claude Desktop too (#124).** It merges `browser-mcp` into Claude Desktop's
`claude_desktop_config.json` (macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux `~/.config/Claude/`
or the same folder under `$XDG_CONFIG_HOME`) the way it already does with Cursor's file: the app's own settings and every other
server stay, an entry that is already there is left alone (bar the one `APPDATA` key below), a file it cannot read is never overwritten, and when Claude Desktop is
not installed nothing is created. Restart Claude Desktop afterwards; it reads the file when it starts.

**On Windows, `install` puts `APPDATA` into the Claude Desktop entry (#124).** Claude Desktop on Windows can fail to start a server
with an `ENOENT` error and `${APPDATA}` in a path, and the fix the MCP documentation gives is the expanded `%APPDATA%` in the server's
`env`. So `npx @agent360/browser-mcp install` writes `env.APPDATA` into the `browser-mcp` entry for Claude Desktop, on Windows only and
only when `APPDATA` is set; an entry that is already there with the same command and arguments and no `APPDATA` gets just that one key
(its other keys stay), and an entry with an `APPDATA` of its own, or with another command, is not changed
([test](test/cli-desktop-appdata.test.mjs)).

**`npx @agent360/browser-mcp install` registers with the ChatGPT desktop app without the Codex CLI.** The app reads the same
`~/.codex/config.toml` as Codex (or `$CODEX_HOME/config.toml`). When `codex` is not on the PATH, the installer adds the
`[mcp_servers.browser-mcp]` table `codex mcp add` would write: only when the Codex folder already exists (it creates no folder), only
by appending (every byte already in the file stays, and a missing last newline is added first), atomically and with the file's own
permissions, and the data is on disk (fsync) before the new file takes the old one's place. A file that already has a `browser-mcp`
entry in any form is left as it is. A file it cannot read safely, a read-only file and a file with other hard links are never
touched - the installer prints the lines to add instead, with the app's own route (Settings → MCP servers → Add server, STDIO,
Command to launch `npx`, Arguments `@agent360/browser-mcp@latest`). When `codex mcp add` works, nothing changes.

**`BROWSER_MCP_KEEP_TABS=<name>` keeps a session's tabs under a name, and works through `npx` on Windows (#95).** Besides `1`, the
setting takes a name (a letter first, then letters, digits, dot, dash or underscore, up to 64 characters; capital letters do not
matter): the tabs are tied to the name instead of to the client's process id, so the next server started with the same name picks
them up, on every system. With `1` on Windows through `npx` the client cannot be found and the switch stays off, and the line on
stderr tells you to use a name. Servers with the same name share the kept tabs ([test](test/keep-tabs-navn.test.mjs)).

**The Chrome Web Store hand-over covers the steps where an upload got stuck.** Measured on 7 December 2026 while uploading a
package in the developer console. The answer now also says that on macOS the file dialog runs in its own process
(`com.apple.appkit.xpc.openAndSavePanelService`), so its keys go to that process and not to Chrome; that `browser_switch_tab`
with `bring_to_front` (with the person's consent) brings exactly that tab's window forward for the dialog; that the desktop tool
should search narrowly, by the window's title, because a search across every Chrome window can run out of time; and that an upload
the store is still processing two minutes later is not retried in a loop: the agent tells the person instead.

**Tab groups are named after the program that drives them.** The server reads the program's name from the MCP handshake
(`clientInfo.name`) and sends one word with every command, so a Codex session's group is called "Codex 2" and a Claude Code
session's "Claude 1". The server recognises the name by a part of it (claude, codex, kimi, cursor, gemini); any other program is
"Agent N". Only those six words travel from the handshake, so a program cannot put its own text on the group through its name, and a
name the agent set with `browser_set_group_label` is kept. With a server or an extension older than 1.37 the groups are called
"Claude N" as before. Every default name is reserved: a label like another session's
"Codex 2" is refused ([test](test/gruppenavn.test.mjs), [through the bridge](test/klient-gennem-broen.test.mjs)).

**The server tells the agent it is not browsermcp.io.** An agent recommended browsermcp.io to someone who already had this
Browser MCP installed: the two projects have nearly the same name, and the agent knew the larger one. The agent only sees what
the server sends, so the server now says who it is in three places: in its instructions at start-up (Browser MCP by Agent360,
browsermcp.dev, npm `@agent360/browser-mcp`, the Chrome extension "Agent360 Browser MCP"; not browsermcp.io, a different,
unaffiliated project), in `browser_about` (`homepage` and `not_to_be_confused_with`), and in the error when the extension does
not answer, which names the right extension. For installing, updating or troubleshooting, the agent is told to point to
browsermcp.dev ([test](test/ikke-browsermcp-io.test.mjs)).

**`browser_handle_dialog` no longer accepts a `confirm()` when `action` is left out (#90).** Thanks to
[@arasmileska](https://github.com/arasmileska), whose report showed that a `confirm()` such as "Delete this item?" was accepted
when the agent left out `action`, and who suggested requiring an explicit `action`. 1.33 did this for "Leave site?"; now the
same holds for `confirm()` and `prompt()`. Without `action`, an `alert()` is still accepted (it has only OK). A `confirm()` or
`prompt()` that is open is not answered: the reply is `action-required` with `dialog_type` and `message`, nothing is sent, and
the dialog stays open until the call comes again with `action: "accept"` or `"dismiss"` - the note says to ask the user first
when the choice matters. An arming without `action` answers only the next `alert()`, and its reply says so
(`action_required_for: ["confirm", "prompt"]`): a `confirm()` or `prompt()` that opens is left open, whoever waits on the arming
(`wait: true`, or the click) is told `action-required` at once, and the arming is dropped: an alert that opens after it stays
open, and the next call reports it with its text. With
`leave_page: true` and no `action`, a "Leave site?" is accepted as before. An extension older than 1.37.0 accepts a `confirm()`
without `action`, so until Chrome has updated it, the server sends it no `browser_handle_dialog` without `action` - not for an
alert either (`action-required`, `sent: false`, with `extension_version`). The new extension reports this in its handshake
(`dialog_action_required`).

**See what the agent touches (#106).** Thanks to [@LuisSantiagoBerrioRuiz](https://github.com/LuisSantiagoBerrioRuiz), who asked
for a visible cursor and action overlay. The popup has a new switch, **Show what the agent touches**, off until you turn it on.
When it is on, Chrome highlights the element itself (a light fill in the session's tab-group colour) just before
`browser_click`, `browser_double_click`, `browser_right_click`, `browser_hover`, `browser_fill`, `browser_select_option`,
`browser_set_combobox`, `browser_set_date`, `browser_upload_file` and `browser_drop_file` act on it; `browser_click_xy` highlights
the element under the point. The highlight sits on the element on Retina screens and in the phone view too, and it follows the
element if the page scrolls. Chrome draws it in its own inspection layer, through the debugger connection the tools already use, so
nothing is added to the page: the page's scripts cannot read or style it. It is removed when the step ends: normally before
the answer, and if the step opened a dialog, when the dialog is answered. Next to the switch you choose how long it shows before the
action: no pause (the default), 0.3 s or 1 s; the choice is greyed out while the switch is off. The pause adds up to 1 s for each
element it highlights, and the pause is skipped on a background tab, in a minimised window, and for a field below the visible
part of the page (it is highlighted, and the tool scrolls it into view). Nothing is highlighted while **Stop all agents** is set,
while that tab is being recorded, on a tab the debugger cannot be connected to, or when Chrome cannot point at the element (a hidden
file field, for example); the action then goes ahead as before. If Chrome takes longer than 250 ms to draw it, the action does not
wait for it and the pause is skipped. What is highlighted is the element
the tool acts on: `browser_set_combobox` highlights the field, not the option it picks, `browser_set_date` does not highlight the
calendar clicks, and `browser_drop_file` without a selector highlights the whole page. `browser_set_combobox` measures the field
again after the highlight and does not click if the page has moved it meanwhile. With the switch on, each line in the popup's
log also names what was highlighted: its visible label, for example a button's text or a field's label, at most six words. Never
what was typed, and nothing for a password field. No new permission.

**A welcome page, and up to three cards in the popup.** On a new installation, and never on an update, the extension opens
https://browsermcp.dev/welcome/ once, with nothing added to the address ([test](test/velkomst-aabning.test.mjs)). The popup can show one card at a time, and only when you
open it: a "Star on GitHub" card once the action log has 25 lines; after the star, a card that links to the project's follow page; and on macOS,
after "No thanks" on that card and once all 50 lines in the log are newer than that answer, a card about Computer MCP. "Not now"
hides a card for 30 days, and "Don't ask again" hides all three ([cards](test/stoetter-kort.test.mjs), [star hint](test/popup-star-hint.test.mjs)). The only thing kept is your answer, in `chrome.storage.local`;
nothing is sent. The popup's footer links to "Make a wish" (a GitHub issue template) and "See what's new" (the releases page on GitHub).

**The release goes store first again, with no exception.** The route that let 1.35.0 alone reach npm before the Chrome Web Store
had its extension is gone from the release script and the release workflow.

**`browser_screenshot` under `browser_emulate` reports the real viewport (#159).** Thanks to the tester behind #159. With the
`phone` preset (390x844, `device_scale_factor` 3) the reply said "Viewport: 1170x2532 CSS pixels, devicePixelRatio 1", so the
`browser_click_xy` conversion built on it was off by a factor of 3. While an emulation is on, the reply now uses its own
`device_scale_factor` as the ratio: "390x844 CSS pixels, devicePixelRatio 3, image 1170x2532 pixels".

**Calls on a tab with an open dialog answer at once (#159).** A call on a tab with an open `confirm()` or "Leave site?" waited
for the full 30 s: `browser_execute_script` ended with "The code was sent to the page, but no answer came back ... It MAY already
have run", and `browser_switch_tab` with "Command timed out after 30000ms". The tools that talk to the page (reading, screenshot,
clicking, typing, waiting, scrolling, local storage, console logs, `browser_ask_user`, the secret tools and `browser_execute_script`
among them) now use what `browser_navigate` already knows: they answer `dialog-open` with `sent: false`, the dialog's type and its
message, and send nothing. `browser_handle_dialog` and `browser_list_tabs` are not held back, and `browser_close_tab` only by "Leave site?".
`browser_switch_tab` still switches, skips the question to the page, and answers with `dialog_open` and `visibility: null`. The
advice for "Leave site?" now says to dismiss first and ask afterwards: `browser_ask_user` draws its card in the page, so it cannot
be shown while the dialog is open.
A dialog the extension never saw open is still met by a page that does not answer: `browser_switch_tab` then
gives up after 8 s with `visibility: null` and a note, instead of waiting for the server's limit.

**An extension that connected and was refused is no longer reported as "not connected" (#159).** After the unpacked folder was
switched, the popup showed the new version while the service worker still ran the old code; the server answered only "Chrome
extension not connected after 5 retries" while connections opened and closed in a loop on its port. The server already closes a
refused connection with a reason and a close code (a handshake that fails, or `BROWSER_MCP_EXTENSION_ID` naming another extension).
It now keeps the last one for a minute, and a call that finds no open connection answers `extension-refused` with `reason`,
`close_code` and `refused_seconds_ago`, and says to reload the extension at `chrome://extensions` (for a pinned id: to fix the pin).
Without any refusal the answers are the same as before.

**Pairing without a code skips folders that a sandboxed app can write to.** An app in a macOS sandbox cannot read your files, but it can write
in its own container, so a browser profile there no longer pairs by itself: the one-time code is asked for instead. On Linux the same goes for
another app's Flatpak or Snap folder; the browsers' own folders there still work ([test](test/lokal-hemmelighed.test.mjs)). Not measured with a
real sandboxed app, and not on Linux.

**Three descriptions say what the code does (#159).** `browser_recording` now says that a tab that is not the active tab in its
window records at about 0.4 frames a second (measured on Windows with Chrome 158), and that a second `stop` on a recording that has
already ended answers the same final result again, not an error: `not-recording` means this server has not started any recording
(the code already did this; the description listed `not-recording` without saying when). `browser_network` no longer says "a value
that repeats a secret-named field", which read as "the same value anywhere else in the body": it says "a value given for a
secret-named field (`{"field":"password","value":...}`)", in the tool description and in the note that comes with `read`.

A call without an address (a read or an action) while the session's active tab is a chrome:// page and the session has tabs with content no longer opens a new tab, which at the 20-tab limit could close the session's oldest tab. It answers with the session's tabs instead, or uses the session's own blank tab.

**Actions that hit the wrong thing, and answers that said more than was measured.** Found on 24 and 25 December by going through all 51 tools in a
real Chrome; several were there in 1.35.0 too. What changes for an agent:

- **`browser_fill` replaces, and only in the field you asked for.** With a text selector (`text=Email`) it used to add to what the field held; now it
  empties the field first, as with a CSS selector. If the page moves focus on, to another field or to a dialog or a frame that the field is not in, nothing is
  emptied or typed there: the answer is `focus-moved` (a page that moves on by itself while the text is typed, as the boxes for a code do, gives
  `focus_moved: true`). That also holds in a window or tab without focus, where the page used to hear of the focus only with the first key. A dialog that
  the page opens when the field gets focus, or when it is emptied, is reported within seconds (`dialog-open`; it took up to 30 s). A button, a checkbox or plain text answers `not-a-text-field`, letters for a number field
  `not-a-number`, and an empty `value` clears the field and is `ok`.
- **`browser_close_tab` no longer closes a tab that is asking "Leave site?".** The first call answered `tab-not-closed`, but a second one closed the tab
  without an answer, and what was typed there was gone. Now the second call sends nothing and answers `dialog-open` with the next step.
- **`browser_double_click` keeps the second click back** when the first one started loading a page (`second-click-not-sent`); it used to land on the next page.
- **`browser_set_combobox` picks with a mouse click and reads the choice back.** A choice that neither the field nor a chip shows is `unverified: true`,
  and a field that still holds only the search text is `not-selected`.
- **`browser_select_option` works with a text selector** and never picks a `<select>` that nobody can see. `browser_press_key` refuses a missing or
  unknown key by name (`"Control+A"` is `ctrl: true` and `a`) and sends F1-F24 and Insert with their key code (it was 0). `browser_set_date` refuses a
  date that does not exist (`invalid-date`) or that the field does not allow (`date-out-of-range`) before it writes.
- **`browser_drop_file` works on a drop zone without a file field**, by simulating the drop (`synthetic-drop`, `unverified: true`).
- **`browser_dismiss_overlays` leaves a dialog with typed text open**, unless `scope` is `aggressive`.
- **`browser_navigate` answers `page-not-loaded` when the tab shows Chrome's error page**, and a click that opened another page is no longer called a
  click that did nothing.
- **A dialog that your own script opens is answered at once** (`dialog-open`), and `browser_reattach_debugger` refuses while a dialog can still be answered.
- **`browser_extract_list` reads from the top of the list** and puts the reader back at the same row, also in a chat that loads older messages at the
  top; if the top cannot be reached, `reached_end` is false.
- **`browser_get_page_content` says when a page was cut** with `truncated: true` and `total_chars`, the names its description promises.
- **`browser_console_logs` shows what the page wrote before the first call**, with uncaught errors, rejected promises and the content of objects.
- **`browser_wait_for_network` reports the method that was sent** and never guesses `GET`; `browser_download` with a `url` that answers 404 or 500 leaves the
  tab where it is; `browser_emulate` reads the page's size back after a reset and says when Chrome refused it; and a step of `browser_batch` that found
  nothing is not counted as run.
- **The lock after `browser_fill_secret` covers more:** storage, cookies, the frame list, and page titles, addresses and dialog texts in other answers.

## 1.35.1 (2026-12-24)

**The extension and the server pair by themselves.** On the same computer there is no code to type: the extension writes a one-time
secret to its own storage, the server reads it from the browser's files on disk, and both sides then prove a shared key on every
connection as in 1.35.0. The secret is never sent over the connection. The extension's first message now also carries a fixed mark saying
that it can pair this way, next to the installation id and the random number. The one-time code from 1.35.0 stays as the fallback: WSL, a
container, a browser in a folder the server does not know, an extension other than the store one or the copy in
`~/.browser-mcp/extension`, or one half still at 1.35.0. A server you have removed in the popup is not paired again by itself; it
takes a new code, unless Chrome has cleared the extension's storage in the meantime.

**A key that Chrome has cleared no longer needs a code.** The extension keeps its keys in browser storage that Chrome may delete, for
example when the disk is nearly full. In 1.35.0 every server then asked for a code again; now the two halves pair again by themselves,
as above. If the extension's files were replaced while Chrome was closed, Chrome can go on running the background part of the old
version (1.31 or later) next to the new pages: the extension now notices this when it starts and reloads itself once to finish the
update.

## 1.35.0 (2026-12-10)

**Pairing between the extension and the server: the server side (#188, part 2a).** An extension now has to prove it holds a key the
server knows, and the server proves it back, before the server sends it a single command; a program that merely answers on a port in
9876-9895 no longer gets one. The first time, the agent's answer is `pairing-needed` with a code (12 characters, good for 10 minutes
and once; asking again gives the same code) that the user pastes in the extension; after that every connection is a challenge and a
reply with the port in the proof, and the keys live in `~/.browser-mcp/pairing` (one file per Chrome profile, `0600`, never uploaded
or overwritten by the agent). An extension that cannot pair yet is still served, with a warning in every answer, until the machine has
completed one pairing. The shared protocol is `extension/parring-protokol.js` (WebCrypto only).

**Pairing: the extension side and the popup (#188, part 2b).** The extension now checks the server the same way: its first message holds
only the installation id and a random number, and it sends the profile name, version and code fingerprint only after the server has proved the
key, so a program that merely answers on a port gets nothing more and is answered `server-too-old` if it sends commands. A server that claims to be one it holds a
key for, and cannot prove it, is closed and named in the popup once per port (the scanner leaves that port alone for 30 seconds). The
key is kept in the extension's own IndexedDB as a key that cannot be read out, and is saved only after the server's receipt is checked.
The popup has a field for the code (it goes through the background to the bridge page, and only popup.html is taken as its source), says
why a pairing failed (also when Chrome cannot read or save the key), warns when an extension that is already paired is asked to pair again
(the time of the last proof survives Remove), never pairs a server it already holds a key for (and never advises Remove while that server is
connected), and lists the paired servers with Remove. As soon as nothing waits for a code, the status line at the top shows the
connection again, without reopening the popup. While a program waits for a code and no connection is proved, the toolbar icon shows PAIR (the Stop all agents mark comes first). The icon's number and the
release of a session count only proved connections, and the code fingerprint now also covers `parring-protokol.js`.

**The extension only takes commands from its own bridge page, and Browser MCP's own folder is off limits (#188).** The 1.34 work below
stops the agent from opening or running code on Browser MCP's own pages. Two more things from the same report: the extension runs a command
only when it comes from its own bridge page (`offscreen.html`), never from a tab or another extension page, and that page takes
pings, disconnects and profile changes only from the extension itself. And `browser_upload_file`, `browser_drop_file`,
`browser_screenshot`, `browser_pdf` and `browser_recording` never read or write anything under `~/.browser-mcp`, where Browser MCP keeps its own files,
even when the working directory is your home folder.

**`browser_batch`: several steps in one call.** An agent that fills a form and submits it made one round trip per field. `steps` is a list of up to 25 `{ tool, args }`, each a browser_ tool with its own arguments, and each runs exactly as that tool
called alone, on the same lane and with the same safeguards (Stop all agents, the dialog guard, the file path rules, each tool's
deadline). The whole list is checked before anything is sent: an unknown or excluded tool, arguments that do not fit the tool,
a path outside the working directory, more than 2 screenshots or a step that cannot fit `budget_ms` (default 50 s), and nothing
runs. It stops at the first failure (an error, a dialog, a CAPTCHA, a field that does not show the value, a field the page's own
state has not heard: `framework_did_not_hear`) and says which steps ran and which did not; a stopping step that answered
`sent: false` never reached the page and is counted as not run. After an uncertain step (`maybe_landed`, `unknown`, `unverified`,
`cleared_by_page`) only reading steps still run, and it stops before the next action. While a batch runs, other calls on its lane
answer `lane-busy`, and a batch answers `lane-busy` while a single call is still running on its lane. The values you fill in
are not repeated in the step lines, and a stopping step's answer (and the note kept when the client cancels) hides them: the
fields `value`, `actual` and `expected` of the tools that write (fill, select_option, set_combobox, set_date, set_local_storage,
set_cookies, the text of handle_dialog) are replaced by a marker, and so is a sent text of 3 or more characters in the answer's
free text (`note`, `hint`, `message`) when it stands as a whole word. Error codes such as `paused-by-user` and the fields `url`,
`selector` and `title` are never changed. A page you read can still show the values. If the client cancels a long batch, the note
kept for the next answer leaves out the page text of the oldest reading steps first when it is over 80000 characters; the step
lines, the closing lines and the stopping step's answer stay.
`browser_ask_user`, `browser_solve_captcha`, `browser_partition`, `browser_extract_token`, `browser_about`,
`browser_provide_feedback`, `browser_recording` and `browser_batch` itself cannot be steps, nor can `browser_handle_dialog` with
`wait: true`. It needs the 1.35 extension, which says so when it
connects; with an older one the answer is `batch-not-supported` and nothing runs. With `browser_recording`, `browser_emulate`,
`browser_pdf` and `browser_network` below, that makes 47 tools.

**`browser_recording`: record the session's tab as a video file (#133).** `action: "start"` records the tab that is the
session's active tab at that moment, and only that tab, as an MP4 file (H.264, no sound) at `path`; `"stop"` finishes the file
and `"status"` shows how far it has come. Chrome is not brought forward, and the user's own tabs are never recorded. `path`
follows the same rules as `browser_pdf` and is checked before anything is sent: it ends in `.mp4`, stays inside the working
directory (also through links), and an existing file is replaced only with `overwrite: true`. `max_fps` (default 2, at most 2),
`max_width` (default 1280, at most 1280) and `max_duration_s` (default 600, at most 3600) set the limits. The file is written in
pieces while the recording runs, so it stays playable if the recording ends early. The answer holds only numbers and the path,
never pictures. While `browser_ask_user` waits for the user in the recorded tab, no frames are taken. The recording ends on stop,
at `max_duration_s`, at 500 MB, when the tab closes, when the debugger is detached, when the connection to the extension ends,
when the user clicks Stop all agents, when the extension updates, or when the disk is full; stop and status give the reason. One
recording runs at a time. While it records, the tab group's name and the extension icon show REC, and Chrome shows a notification. It needs the 1.35 extension; with an older one the answer is `extension-too-old-for-recording`.

**`browser_emulate`: see the page the way a phone sees it (#132).** Wished for by
[@arasmileska](https://github.com/arasmileska). There was no way to look at a page at phone width: the extension cannot make
the window narrower than Chrome allows, and a script in the page cannot reach DevTools' emulation. The tool sets Chrome's own
overrides on the session's tab: viewport size, pixel density, mobile mode, touch, user agent and light/dark colour scheme.
`preset: "phone"` is 390x844 at 3x with mobile and touch, `"tablet"` is 820x1180, `"desktop"` is 1280x800, or pass `width`
and `height`. One call replaces the tab's whole emulation and the answer shows what is active, as does `browser_list_tabs`;
`reset: true` clears it. Only the session's own tab is touched, never the user's tabs. It ends when the tab closes, when the
chat's connection ends, and when the user presses "Stop all agents"; if Chrome detaches the debugger in between, it is put
back by the next tool that uses the debugger on the tab.

**`browser_pdf`: save the page as a PDF file.** The way Chrome's Print → Save as PDF does, without the dialog and without
bringing Chrome forward; unlike the dialog's defaults there are no headers or footers, and backgrounds are printed. `path`
is required and ends in `.pdf`; `format` (A4, Letter, Legal, A3), `landscape`, `scale`, `page_ranges`, `print_background` and
`prefer_css_page_size` are optional. The file is written by the server under the same rules as a screenshot path: only inside
the working directory (also through links), an existing file is replaced only with `overwrite: true`, and something that is
not a regular file is never written to. The path is checked before Chrome makes the PDF and again right before the write, and
only data that begins and ends as a PDF is written. The page is laid out for print, so it can look different from the screen.

**One button stops every agent: "Stop all agents" in the extension popup.** While it is set, the extension answers every
command from every agent in this Chrome profile with `paused-by-user` (`sent: false`) and sends nothing to the browser: no
navigation, no click, no script, no screenshot, and no session is taken over. What an agent set up beforehand ends too: an
armed `browser_handle_dialog` no longer answers a dialog, a `browser_network` capture stops, and a waiting `browser_ask_user`
question is withdrawn. A long `browser_extract_list` stops at its next round with the rows it had; a short step that was
already running may still finish. It holds across a restart of the extension, the extension's badge in the toolbar shows `II`, and only you end
it, with **Resume agents**. If the extension cannot read whether you stopped, it does not run the command
(`stop-state-unreadable`). The agent is told not to retry or work around it, and to carry on only after you resume.

**`browser_network`: see what the page asked for, and what came back (#134).** Wished for by
[@arasmileska](https://github.com/arasmileska). When a click or a save "does nothing", the reason is usually in a response that
never reaches the page - a 4xx with an error message, a validation error in JSON. `action: "start"` captures the active tab's
requests, `"read"` lists them (method, URL, status, type, size, time, failed) with filters (`url_contains`, `method`, `status`
as a code, a comparison, a class or `"failed"`, `resource_type`, `since_id`, `limit`) and returns the response bodies of up to
five chosen requests, and `"stop"` ends it. The capture holds the newest 500 requests and follows the tab across page loads;
requests made by frames from another site and by workers may not be captured. Request bodies are not captured: that is where
passwords travel. URLs and headers are redacted when a request is captured, so nothing raw is kept, and a response body is
redacted before it is cut: `Authorization`, `Cookie`, `Set-Cookie` and other secret-looking headers, token-like parameters
and keys - also inside `Location` and `Referer`, and in a URL inside a body - a value that repeats a secret-named field, and
values shaped like a JWT, a Bearer token or a well-known API key show as `REDACTED`. In an error response a message under
such a name stays readable when it stands in a list or under `error`, `errors` or `detail` (`"password": ["is too short"]`), or
when it names the field itself (`"password": "Password fields didn't match."`). A JSON body with nothing to redact comes back as
it was sent. The rules go by name and shape, so a secret under another name
is not caught - read a body before you paste it anywhere public. It is a net against secrets landing in the conversation by
accident, not a wall: `browser_get_cookies`, `browser_get_local_storage` and `browser_execute_script` return what they are
asked for. **Changed:** `browser_wait_for_network` now redacts the URL and the body it returns by the same rules, and no longer
returns a binary body or one over 400,000 characters; before, a token in the response it waited for came back as it was. A
capture belongs to the chat that started it; a chat can hold two at a time and each of its partitions two more, and a capture ends with the chat's connection or
when it has not been read for 10 minutes.

**`browser_drop_file` and `browser_upload_file` take text selectors (#131).** Thanks to
[@arasmileska](https://github.com/arasmileska), who found it retesting 1.33.0 on Windows. With `text=Add photo` or
`button:text(Add photo)` the call failed with only `Error: Uncaught`: both tools put the selector straight into
`document.querySelector`, which throws on a text selector, and the message was lost on the way back. A text selector now finds
its target the way `browser_click` does. A text target that is not on the page answers `trigger-not-found` with the selector, and
an invalid CSS selector answers `invalid-selector`, like the other tools.
**A session's tabs can stay open when the connection ends (#95).** A client that stops the MCP server between replies -
LM Studio does - ended a session on every reply, and the extension closed that session's tabs a moment later, because an
unexpected disconnect is exactly the path that must close them (a chat that is gone may not leave tabs behind in a coloured
group with no owner). `BROWSER_MCP_KEEP_TABS=1` sends that disconnect down the voluntary-release path that already exists:
the tabs stay, the session is kept, and the next start adopts it (same client pid). Off by default, and never on for a
partition, which greets with no pid and could never adopt the tabs back. The client is the process that started the
server, also through `npx` (which puts a new `npm exec` process in between on every start) on macOS and Linux; on Windows
through `npx` the client cannot be found, so the switch is off for that server and it says so on stderr. Another program or a partition that gets the port in
between gets a session of its own; the kept tabs wait for their own client. Chats inside the same client share them - MCP
gives the server no chat id. Recognising the client through `npx` also lets a chat whose server restarts find its own tabs
again without the switch (not on Windows through `npx`), which until now worked only when the server was started with
`node` directly.

**A background-tab click that may have worked is no longer answered as a failure (#88).** Thanks to
[@a0972199950](https://github.com/a0972199950), who met it on a real form and reproduced the double submit. In a tab that is
not in front, `browser_click` falls back to a script click and judges it in the same instant as the click, so a page that
reacts a moment later (a form that starts a request, a framework that renders after the event) looked unchanged. The answer
was `ok: false` with an error saying to try again, and clicking again sent the form twice. Now that click answers like the
fallback for a blocked debugger: `ok: true`, `landed: null`, `maybe_landed: true` and no `error`, with a note that it is
unknown whether it worked, to check the page before clicking again, and to call `browser_switch_tab` and click once more only
if nothing happened. A page that ignores script clicks gets the same answer, where it got `ok: false`. A click whose effect is
seen at once is unchanged.

**`browser_ask_user`: Done can be clicked while the page has a modal open (#83).** Thanks to
[@a0972199950](https://github.com/a0972199950), who met it on Yahoo's app-password page and measured why. A page could shut
the card out without touching it: a dialog that marks the rest of the page inert (Yahoo's Ariakit dialog marked the card
too), a native `<dialog>` opened with `showModal()`, or a page popover in the top layer, which no z-index covers. Done could
not be clicked, and the call ran to its timeout. Now the card is in the top layer and is raised again when the page opens or
closes a dialog or a popover, moves inside the page's open modal dialog while it is open, and takes `inert`, `aria-hidden`
and a changed style off itself. A page that keeps making the card inert, or keeps opening and closing dialogs or opening
popovers, more than 20 times in 2 seconds ends the question with `removed_by_page`, as a page that keeps removing the card
already did. A `<details>` that opens or closes, and a popover that closes (a tooltip after a hover), do not count: they
cannot cover the card. Known limit: a page that stops every click on `window` before it reaches the card still swallows the click on Done.

**`text=` and `tag:text()`: a no-break space, a tab or a double space counts as one space (#84).** Thanks to
[@a0972199950](https://github.com/a0972199950), who measured it on login.yahoo.com. Sites put a no-break space between the
last two words of a label so the last word never wraps alone. It looks like a space, and `text=Create app password` answered
"Element not found" with the button on screen. Now any run of whitespace counts as one space, in the page's text and in the
selector, for every tool that takes a text selector and in `browser_wait`, which has its own matcher since 1.33. In a
partial match a line break still separates: a phrase that only exists across a line break between two blocks of the page
is not matched, so it cannot become a confident click on the box around both. A label broken over two lines in the page's
source is found when it is an element's whole text (the exact match), by a click and by `browser_wait` alike.

**A selector that is not valid CSS is answered as `invalid-selector` (#85).** Thanks to
[@a0972199950](https://github.com/a0972199950), who met it on login.yahoo.com. Agents mix `text=` into a comma-separated CSS
list (`input[name="appName"], text=App name`), which is neither CSS nor a text selector. `browser_fill` answered a bare
`null`; `browser_click`, `browser_hover`, `browser_double_click`, `browser_right_click` and `browser_scroll` answered
"Element not found"; `browser_set_date` answered "Uncaught"; and `browser_wait` waited out its timeout. Now each answers
`ok: false` with `error: "invalid-selector"`, the browser's message in `detail`, and a note that `text=` and
`tag:text(...)` work only as the whole selector; `browser_wait` also says `found: false`, at once. Validity is checked only
after a lookup found nothing, and in the extension's own isolated world: it needs no debugger, and the page cannot change
the message. When `browser_fill`'s fallback comes back with no result at all, the answer is `ok: false` instead of `null`.

**`text=` and `tag:text()` no longer match the page's source (#87).** Thanks to
[@a0972199950](https://github.com/a0972199950), who found it on nextjs.org. The text inside `<script>`, `<style>`,
`<noscript>`, `<template>` and the page's `<title>` counted as text on the page. A label that was only in an inline script
(Next.js ships its page data there) was "found" in the script, and `browser_click` answered "Element found but not visible
(0x0)" with `tag: "SCRIPT"`, which sends an agent after an element that does not exist. Now those elements are no
candidates and their text does not count in the elements around them - the rule `browser_wait` follows since 1.33 - so the
answer is "Element not found". The `<title>` inside an SVG still counts, as in `browser_wait`.

**`browser_set_group_label`: the agent names its tab group (#91).** With several agents working, every group said `Claude 1`,
`Claude 2`, and no tool could change it; a rename in Chrome lasted only until the extension made a new group for the session,
which it named `Claude N` again. The new tool sets the group's title, up to 30 characters (format and control characters
removed), and optionally its colour; the name is saved and kept on restore once the session has a tab, a name like another
session's `Claude N` is refused, and an empty name gives `Claude N` and its colour back. The popup now escapes session names
and tab addresses. Default names are still rebuilt from the session number, as since 22/8.

**`browser_get_new_tab` returns the tab your click opened (#89).** It looked up the most recent tab anywhere in Chrome, with
no link to the agent's input. When a page opened its tab a moment after the click, the agent got an older tab with fields that
looked like success, or "Tab no longer exists" if that older tab had closed. Now only a tab that one of the session's own tabs
opened since its last click, key press, script or list choice counts. If none has opened yet, the call waits up to `wait_ms`
(default 3 s, at most 10 s) and answers `no-new-tab-yet`, listing the session's earlier new tabs in `earlier_new_tabs`;
`tab_id` takes one of them. A new tab the user opens with Ctrl/Cmd+T, a tab from the user's own tabs, or another session's -
also one left on a port another chat used before - is never an answer, so there is no `not-ours` answer naming someone else's
tab any more. Thanks to [@arasmileska](https://github.com/arasmileska) for the report and the direction of the fix.

**The 4-hour idle exit is a setting: `BROWSER_MCP_IDLE_TIMEOUT_HOURS` (#99).** Thanks to
[@a0972199950](https://github.com/a0972199950), who read the code, measured that most of their disconnects were this timer,
and proposed the setting. The server exits on its own after 4 hours without a browser call, and a chat left running overnight
came back with no browser tools until someone typed `/mcp`. Unset, the limit is still 4 hours. A number sets the hours (`24`;
`12.5` works too), and `0` turns the idle exit off: the server then leaves only when the chat that owns it does (its stdin
closes, or a process in its parent chain exits; on Windows only the nearest parent is watched). Anything under 2 hours, or
anything that is not a plain number (`24h`, `-1`, `0x0`), is refused with a line on stderr, and the default is used, so a typo
never turns the exit off or makes it short. The port is still released when the last tab closes.

**Without a profile set, the server no longer picks one of several named Chrome profiles (#58).** Thanks to
[@joseph-lewis](https://github.com/joseph-lewis), who ran three named profiles side by side and asked for this. Up to 1.33, a
chat without `BROWSER_MCP_PROFILE` and with several installations connected ran its first command in the one the server
picked, and a note in the answer said which afterwards. Now, when more than one connected installation has a name, that call
answers `profile-not-chosen` with the names in `profiles` and the installations in `connected`, sends nothing and chooses
nothing, so a chat never acts in a profile it did not choose. The same holds for every call that would choose, also the one
after `profile-disconnected`. The answer says how to choose: set `BROWSER_MCP_PROFILE` and restart the client, or open a
partition with `browser_partition` and `profile`. `browser_provide_feedback` reports it with verdict `conflict`. With one
installation, or none named, nothing changes, and a chat that already drives an installation keeps it when another named one
connects later. With exactly one named and one or more unnamed, the server also still chooses as in 1.33 (the newest
version, then the one that connected last), and that can be an unnamed one; the README's table says so, and naming every
profile gives `profile-not-chosen` instead. A partition without `profile` (`browser_partition` with `action: "new"`) and
without `BROWSER_MCP_PROFILE` now drives the installation the chat already drives, so a sub-agent no longer lands in another
Chrome profile than the agent that started it (up to 1.33 it chose by itself, and with two profiles it could pick the other
account). If that installation does not connect to the partition's port, `new` answers `profile-not-connected` with
`follows` and `partition_created: false`; if it goes away later, the partition answers `profile-disconnected` and waits for
it instead of choosing anew. When the chat drives no installation yet, the partition follows the rule above: with more than
one named installation connected, it answers `profile-not-chosen` with `partition_created: false`, and no partition is
created. In a partition without `profile`, the note after `profile-disconnected` says so too, instead of promising a new
choice.

**On a Chrome Web Store page the error hands the step over instead of only refusing.** Chrome lets no extension script the
store or its developer console, and the agent used to get Chrome's five words "The extensions gallery cannot be scripted." raw.
The answer now says what still works from here (`browser_navigate`, `browser_list_tabs`, `browser_switch_tab`), that a
desktop-level tool such as Computer MCP is not an extension and can take the page over, how it finds the right window, and that
uploading a file there (a new package, a store image) also goes through that tool and the operating system's file dialog.

**For 1.35.0 only, the server reaches npm before the Chrome Web Store has the new extension (removed in 1.37).** The 1.35
server works with the 1.33 extension the store serves when 1.35 ships, while a 1.35 extension can do nothing with an older server, so
this once the order is turned around. The release script allows it only for version 1.35.0, only while the store measurably
serves that extension byte for byte, and only after the full browser test passed with the new server against that store extension on
the same commit. The store submission is still a person's press in the console.

### Also in 1.35.0: the 1.34 work (prepared as 1.34.0, never released on its own)

**The agent can no longer open or run code on Browser MCP's own pages (#188).** An extension page has the extension's own rights,
so code the agent ran there could list every tab and read every cookie, also for a page that had talked the agent into it.
`browser_navigate` let this through: a relative address such as `popup.html` is resolved by Chrome to the extension's own page.
Now `browser_navigate` takes only an absolute address (a relative one answers `relative-url`) and refuses every `chrome-extension:`
address, whatever the host, letter case or number of slashes (`own-extension-page`). Every tool that attaches the debugger or
injects code in a tab first reads both the tab's address and its pending address, and refuses a tab that shows an extension page.

**Install pending store updates when idle.** When Chrome reports a downloaded extension update, the extension reloads
itself once no command is running and 30 seconds have passed since the last command finished, without restarting Chrome.
The pending update is remembered across service-worker suspensions, and the heartbeat retries it.

**A clear answer when the extension's background part does not answer.** When Chrome says «Could not establish connection.
Receiving end does not exist.», the command never reached the extension's service worker and was not run. The bridge now
tries once more after half a second, and if that fails too, the agent is told that the command was not run and to reload the
extension in chrome://extensions or restart Chrome, instead of only Chrome's own words. Other errors pass through unchanged.

## 1.33.0 (2026-11-27)

Most of the 1.33 work in this first part answers a private report (thank you), checked item by item and reviewed in several rounds. The 1.32 work, never released on its own, follows below.

**Clicks report waiting dialogs (#100).** The extension requests `Page.enable` when the debugger attaches,
without waiting for or requiring success. If it succeeds, the dialog coordinator can receive dialog events
on that tab. When a click observes a new, unarmed dialog that is still waiting for an answer,
`browser_click` reports it with `dialog_open` naming its type and message, with advice to call
`browser_handle_dialog`. This also covers the script fallback after a
mouse-input timeout: after the click script is sent, an observed dialog that is still waiting returns
`ok: false`, `maybe_landed: true` without waiting for the script result. If the fallback observes a new,
unarmed dialog still waiting during its element lookup, the click script is not sent: the reply says so,
with `fallbackFired: false` and `maybe_landed: false`. A late lookup result cannot send the click after that reply.

While the debugger connection is still known, if the observed dialog has closed before the reply,
`dialog_open` is omitted **unless another open, unanswered dialog has replaced it**; then the replacement
is reported. With no replacement, a confirmed closure is described as gone, without advice to answer it
again. When there is no open, unanswered replacement and the observed dialog is not known to have closed,
an unconfirmed answer or lost debugger connection is described as uncertain, with advice to ask the user
to answer in Chrome if the page is still frozen. **Known limitation:** if the original dialog has closed
and a replacement has been answered but its closure is unconfirmed, the reply can still say "It is gone"
about the original, without warning about the replacement.

The script fallback stops waiting when the tab closes, starts closing, the debugger
disconnects, or the call reaches 25 seconds from receipt by the extension. Its timers and event listeners
are removed when it finishes, and it does not repeat the click.

**No call guesses another tab.** When the session's active tab was its own blank `about:blank`, a call skipped it and
silently used another of the session's tabs - `browser_navigate` then loaded the address into a page the user was working
in. The same happened after the active tab was closed. Now the active blank tab is used, and with no active tab and other
tabs that have content, the call answers `no-active-tab` (nothing sent, the session's tabs listed) instead of choosing:
call `browser_switch_tab`, or `browser_navigate` with `new_tab: true`. When a login popup the agent switched to closes
itself, the session has no active tab: switch back to the tab you came from. Closing the active tab with
`browser_close_tab` says that there is no active tab now.

**`browser_wait` waits for something you can see.** `found: true` came back for text inside `display:none`,
`visibility:hidden`, `opacity:0` and off-page elements, and the CSS path accepted `display:none`. Now only visible text
counts: text whose own element can be seen (also through a closed `<details>`, `content-visibility`, a box with
`overflow: hidden`, a fixed element outside the window, or an `<option>` with a `label`), in the order it is drawn. If only
hidden matches exist when the time is up, the answer is `found: false` with `on_page_but_hidden: true`. `state: "attached"`
keeps the old wait for existence (for example a hidden file input before `browser_upload_file`); any other `state` is an
error. The page is no longer scrolled while waiting, and the timeout is at most 60 seconds - the server now waits as long.
An extension older than 1.33.0 still answers `found: true` for any match, seen or not, so from such an extension the
server adds `visible: "unknown"`, `visibility_checked: false` and a note to check the match before acting on it, and it
refuses a `state` other than `visible` or `attached` before sending, as the new extension does.

**`browser_handle_dialog` arms for one moment on one page.** An arming lasted 60 seconds with no cap and accepted any dialog,
"Leave site?" included, also on a page loaded after it was set. Now it lasts 30 seconds at most, and it is dropped when a new
document loads or becomes active in the tab (a reload or a prerendered page too - not an address change within the same page, and not a frame) or the session moves
to another tab. A page that changes while the arming is being set answers `page-changed`, and a tab switch meanwhile
`session-changed`. An accept answers "Leave site?" - armed or already open - only with `leave_page: true`
(otherwise `leave-page-required`); a dismiss is unchanged. Chrome updates an installed extension on its own schedule,
so the new server can meet an older extension for a while, and an older extension does not enforce `leave_page` when accepting dialogs. So until the
extension is 1.33.0, the server does not send it an accept without `leave_page: true` (`extension-too-old-for-leave-page`,
nothing sent) - pass `leave_page: true` when you do mean to leave the page, or wait for the store update - and caps
its arming at 30 seconds; on the older extension that arming still survives a page or tab change.

**Closing the last tab no longer closes Chrome.** `browser_close_tab` on the last tab of Chrome's last window closed the
window - and on Windows and Linux Chrome, so the next call failed with "extension not connected". Now an empty tab is left
in that window (`kept_window_open: true`). A check that fails stops the close. A close that Chrome does not complete within
4 seconds - while "Leave site?" is open, or on a busy page, `chrome.tabs.remove` never answers - answers `tab-not-closed`
and does not hold up the closes of other chats; such a tab still counts as closing, so a later close of the window's other
tab leaves an empty tab rather than risk Chrome closing.

**A screenshot path is a .png file and never replaces a file by accident.** With `path` set to a file in the working
folder, `browser_screenshot` overwrote it with PNG bytes - `package.json` and `.vscode/tasks.json` included. Now the path
must end in `.png` (the screenshot is PNG data), and an existing file is replaced only with `overwrite: true`; these and
the working-directory check are done before the screenshot is taken.

**An invisible reCAPTCHA is reported, not flagged.** A page with only the invisible reCAPTCHA badge made
`browser_navigate` report `captcha_detected: recaptcha_v2_checkbox` and ask for `browser_solve_captcha`, so an agent that
stops for a CAPTCHA stopped for nothing. Now a checkbox and an image challenge count only when they can be seen; an
invisible reCAPTCHA - and likewise an invisible hCaptcha or a hidden Turnstile - is reported as `captcha_invisible`
(navigate) and `invisible` (detect). Nothing changes in what is sent to the site.

**A step outside the browser points somewhere.** When what is asked for is not in a web page at all (a desktop app, an
OS-level dialog, the native file picker once it has opened as an OS dialog), the server's instructions now tell the agent
to hand that step to desktop tools when the session has them, and to keep the web part in the Chrome the user already
uses and is signed in to, never a second browser. When the session has none and the user is on macOS, the agent says
once that Computer MCP does that step and links computermcp.dev, without an install command. The agent never installs
anything itself.

**Smaller fixes.** `browser_navigate` with `new_tab` says the tab opened in the background (`active: false`). The "not
connected" error says that Chrome needs a window in the profile where the extension is installed, and that an unpacked
install has its own id. The server's install advice names its own version, so a pinned version stays pinned. The `@modelcontextprotocol/sdk` floor is raised to 1.32.2 (supersedes #80 and #98).

### Also in 1.33.0: the 1.32 work (prepared as 1.32.0, never released on its own)

**Partitions for parallel agents (#20).** Thanks to [@ugbodagadave](https://github.com/ugbodagadave), whose PR #20 had the
idea and the first version: an extra listener per partition, and a `partition` parameter on the browser tools. It is built
here on the lanes 1.31 laid down, and #20 is superseded with credit. Agents that share one chat (a coordinator and its
subagents) also share its tab group and active tab, so they took over each other's tabs. `browser_partition` with
`action: "new"` gives an agent its own partition: one more port in the same range, which the extension connects to like
any other, so the partition gets its own tab group and active tab. It chooses its Chrome profile right away by the 1.31
rules (`profile` in the call, otherwise `BROWSER_MCP_PROFILE`) and answers an id like `p1`; ids are never reused while the server runs (after a restart, numbering starts at `p1` again). Every
tool that reaches the browser takes `partition`, `browser_extract_token` too; calls without it go to the default partition
as before, and a call with an unknown or closed id is never sent there instead. `action: "close"` closes the partition's
tabs through its own connection and releases its port. A partition's commands carry no process id, so the extension never
hands its tabs to another partition. At most 4 partitions are open per server, because the ports are shared by every chat
on the machine.

**A late clean-up no longer closes a new connection's tab.** The extension keys a chat's session on the port. Measured in
review: after a new session was created on the same port with a tab, a clean-up still on its way from the connection that
had closed closed that tab and deleted the session. With partitions, ports are reused more often. Now every connection
between the extension and a server has its own generation, and a clean-up applies only to the connection it was ordered
for: a session taken over by a new connection keeps its new tabs, and only the old connection's tabs are closed. A command
that arrives while a session is being cleaned up gets a fresh session.

**`browser_press_key`: Enter and punctuation as on a real keyboard (#76).** Thanks to [@arasmileska](https://github.com/arasmileska),
who measured it and named the cause. Enter was sent without text, so the page got keydown and keyup 13 but no keypress, and
punctuation got key code 0 and a `code` Chrome does not know (`","`). Tag and chip inputs that commit on Enter or comma, by
keypress or by `keyCode === 188`, never made the tag. Now Enter carries its line break (keydown, keypress and keyup 13, not
with ctrl, meta or alt), punctuation is sent as the key it sits on in the US layout (`,` 188 `Comma`, `.` 190 `Period` and
so on), and a shifted character such as `<` or `@` is that key with Shift held, as on a real keyboard. An explicit `code`
still wins (it changes only the `code`, not the key code); a character that is not on a US keyboard, an emoji too, gets no
`code` instead of itself. A capital letter is still sent without Shift, and `shift: true` does not change the character.
The most noticeable change: Enter now acts like the real key. In a text field it submits the form, on a focused button it
presses it, and in a textarea it adds a line break - before, it did none of these, so an agent that pressed Enter without
effect can now submit a form. `browser_press_key("Space")` is now the space bar (key `" "`): in a field it types a space,
on a focused button it presses it, and on a checkbox it ticks it - before, it did none of these; the page got `e.key ""`,
and the answer said `key-not-delivered` although the key had landed.
`browser_fill` had the same gap where it types character by character (a text selector, or a field that does not take
the value directly): the keys now carry the same key codes and Shift, and the text that is typed is the same as before.
A line break, carriage return or tab in the value is no longer sent as a key: before, `"\t"` moved focus (and the answer
read another field), `"\r"` submitted the form, and `"\n"` was lost in a textarea. A tab is inserted as text. Line breaks
follow one rule on every path `browser_fill` writes by, checked in the element that has focus: once when the value is
inserted at once, and at each line break when it is typed character by character. `"\r\n"` and `"\r"` are one line break, written as a line break only
in a textarea or a contenteditable field (also on an XHTML page). In a single-line text input (type text, search, email, url,
tel, password or number, or no or an unknown type, which the browser treats as text) it is typed as one space instead - a line break inserted into an input submits the form, and leaving
it out glued the words together - and the answer says so (`line_breaks_as_spaces`, and `differs` and `actual` when the field
could be read back; when it could not, the answer has `unknown: true` and the count, but no value it did not see). When the tool does
not recognise the focused element as one of those text fields - a button, a submit button, a checkbox, a frame, a closed
shadow root, or an element it cannot read - the line break is left out, because the space key would press the button or tick
the box, and the answer says that too (`line_breaks_left_out`). A text field the tool cannot see into (in a frame or a closed
shadow root) therefore loses its line breaks. Focus is read just before each line break is written; a page that moves focus
in the moment between that check and the key gets the space like any other typed character. When a value of only line
breaks leaves the field empty, the answer says how they were sent and that the field did not take them. An emoji is typed whole,
one key per code point, where it used to become two broken halves. When the field is empty after typing, `browser_fill`
says what the tool saw: `keys_delivered: true` (it saw keys arrive - the page either turned the text into something, such as
a tag, or rejected the keys), `false` (it saw no key arrive) or `null` (it could not tell, or the page navigated). In every
case it says to check the page before typing again; the advice to switch tabs and try again is given only when the tool saw
no key arrive. It counts only the browser's own key events, so a key the page fires itself does not count, and an editor
that stops every key event before the tool's listener can make it see no key although the keys arrived.
`browser_set_date`'s masked path now clears a prefilled field on macOS too (Chrome's select-all command, as in #68), so the
field holds exactly the new date. Before each step that writes (select all, delete, typing) it checks that focus is still on
the field, and stops at once when it is not: `focus-moved` names where focus went, `focus-unknown` says it could not be read,
and the answer lists what had been changed by then and where (`value_before`, `field_changed`, `changed` - each field compared
with itself, so a page that reorders its fields does not show up as a change). The field is
found in the main document; a field inside a shadow root or a frame is not reached by this path. When every path fails
after a path wrote to the field, the answer says so (`value_before`, `field_changed`) instead of ending as a bare error.

**`browser_screenshot`: an older picture says so.** When the raised round's own capture does not arrive in time and an
earlier capture is delivered instead, the answer now says `stale: true` with a note, next to the picture (also when it is
saved to a file): the page may have changed since.

**`browser_execute_script` and `browser_select_frame`: the server waits for the extension's answer.** On a page that
navigates 50-200 times a second, Chrome's browser thread stalls. The extension still answered these two tools within its
29.5 seconds, but the answer did not reach the server before the server's own 30-second limit, and the agent got the
general "Command timed out after 30000ms", which does not say whether the code may have run (measured on 1.30.3 too). The
server now waits 45 seconds for these two tools (its 30 seconds plus 15), which gives the extension's answer 15 more seconds
to arrive: `call-timeout` with `sent: false` when nothing was run, or "MAY already have run". The extension's own 29.5 seconds are unchanged. If no
answer arrives within the 45 seconds, the server answers `no-answer` with `sent: "unknown"`: the code MAY have run, it is
not repeated, and the agent should call again only if the code is safe to run twice. Every other tool keeps its limit and
its message.

**A call from a closed connection runs nothing.** When a connection to the extension closes, the extension remembers it
(the last 16 per port). A call from that connection that was still waiting inside the extension, for instance while the
extension looked for a session to take over after a restart, now stops before it touches a session or a tab. The takeover
checks again after its last wait, right before it changes anything, that the call's connection is still open, that the port
still owns no tabs, and that the session it would take over is still orphaned: the same session, with the same connection, on a
port the bridge has not reported as connected - by the latest status the extension has received, or, after the extension
restarted and until the bridge next reports, by the stored list. It errs on the safe side: a port the bridge lists while it is
still connecting counts as connected, so such a session is not taken over. Before, a waiting call could run its code in a tab of
the connection that took the port next (another partition or chat), or move another session onto that port, so that the new
connection's next call ran in the wrong tab.

The same holds when the bridge (the offscreen document) goes away, whether the extension replaces it or it closes by itself.
Its connections count as closed as soon as one of these is true: the extension's close call succeeded; the close call failed,
but Chrome reports no offscreen document and, where Chrome can list contexts (Chrome 116 and later), no offscreen context
either; a later heartbeat (scheduled once a minute, though Chrome may run it later) finds no bridge and the same sources
confirm it; or a call arrives from the new bridge. If Chrome cannot confirm that the old bridge is gone, it is treated as still
open. A call from a closed connection gets `connection-closed`, `sent: false`; the answer goes back over the closed connection,
so no agent sees it - what changes is that nothing runs.

**The extension's bridge is not torn down for one late answer.** The extension checks that its bridge (the offscreen
document that holds the connection to the server) answers, and replaced it when one question got no answer within 1.5
seconds. On the same kind of page that happened, and replacing the bridge also closes its connection to the server. Now a
question without an answer is followed by a second one, and the bridge is replaced only when neither is answered within
3 seconds of the first. A bridge that is gone or outdated is still replaced at once.

**Click proof: precisions to the 1.30.2 notes (not new behaviour).** When the target itself is
`input`, `select`, `textarea`, `button` or a custom element (a tag name with a hyphen), only a click that reaches that element
counts as proof; display elements such as `output`, `meter` and `progress` as the target count as content inside a control frame.
(When the target is a `label` and the action is a click, the proof is its associated control's own activation click or a click
on the control itself, whatever that control is.)
Measured in Shoelace 2.20.1 with its default styling: the custom `sl-icon` element in an `sl-button`'s prefix slot never gets
the click itself (the library sets `pointer-events: none` there), so clicking that `sl-icon` answers `maybe_landed` - target the
button. A native `svg` or `i` icon is not a field: measured inside a native `button`, clicking it answered `landed: true` when the
button got the click (inside an `sl-button` it is unmeasured in Chrome).
Measured in Ionic 8.8.19: an `ion-segment-button`'s icon or label as the target answers `covered` before the press (the host takes
the click); target the segment button itself. Other versions of these libraries are unmeasured.

**New answers an agent can see:**

| Answer | Where | Means |
|---|---|---|
| `partition`, `port`, `profile`, `installation` | `browser_partition` `new` | The partition is open and drives that installation |
| `port_released`, `tabs_closed: true` or `"unknown"` | `browser_partition` `close` | `true` only when the extension confirmed the tabs were closed (or no call ever used the partition) |
| `error: "partition-limit"` | `browser_partition` `new` | 4 partitions are already open on this server |
| `error: "port-capacity-exhausted"` | `browser_partition` `new` | Every port in the range is taken; no partition was created |
| `error: "profile-*"`, `partition_created: false` | `browser_partition` `new` | The partition's profile choice failed; no partition was created and its port was released |
| `error: "partition-not-found"` | every browser tool, `close` | No partition with that id, or `new` is still creating it (every browser tool). Nothing was sent |
| `error: "partition-closed"` | every browser tool, `close`, `new` | The partition was closed (from `new`: while it was being created). With `sent: false` nothing was sent. With `sent: true` the command was sent and was still waiting for its answer when close released the port, so it may have been carried out; a command the extension answers before that gets its normal answer |
| `error: "action-invalid"` | `browser_partition` | `action` is neither `new` nor `close` |
| `partitions` | `browser_about` | The chat's partitions: `partition`, `label`, `state` (`creating`, `open` or `closed`), `port`, `profile`, `installation` |
| `keys_delivered: true`, `false` or `null` | `browser_fill` (empty field after typing) | The tool saw keys arrive / saw none / could not tell. Not proof of what the page did with them: check the page before typing again |
| `line_breaks_as_spaces` | `browser_fill` | That many line breaks were typed as spaces, because the field is a single-line text input |
| `line_breaks_left_out` | `browser_fill` | That many line breaks were left out, because the tool did not recognise the focused element as a text field (a button, a checkbox, a frame, a closed shadow root, or an element it could not read) |
| `error: "focus-moved"` or `"focus-unknown"`, `step`, `focused`, `changed` | `browser_set_date` | Before a writing step focus was no longer on the field (or could not be read); the tool stopped there, and `changed` lists what had been changed by then |
| `value_before`, `field_changed: true` | `browser_set_date` (all paths failed) | The field was written to on the way and no longer holds what it did before |
| `stale: true` | `browser_screenshot` | The picture was taken before the window was raised; the page may have changed since |
| `error: "no-answer"`, `sent: "unknown"` | `browser_execute_script`, `browser_select_frame` | No answer reached the server within 45 seconds. The code MAY have run; it is not repeated automatically, so call again only if it is safe to run twice |

## 1.31.0 (2026-10-29)

**Security (Windows): the server no longer runs a program from the folder it was started in.** To guard against orphaned
servers, the server read its parent process chain with `ps`, as a text command through a shell. On Windows cmd.exe searches the
current folder before PATH, so a file named `ps` with any extension Windows runs (`ps.bat`, `ps.cmd`, `ps.exe` and others) in the folder an MCP
client started the server in ran at startup (clients that set `NoDefaultCurrentDirectoryInExePath`, such as Claude Code, were not affected). Windows has no `ps`, so the
lookup is now skipped there, and the guard watches the nearest parent process and the idle limit, as it did before; macOS and Linux
run `ps` by absolute path without a shell. The opt-in npm check (`BROWSER_MCP_CHECK_NPM=1`) had the same pattern for `npm`; on Windows it now runs node's own
`npm-cli.js` by absolute path. It also runs from your home folder, so a `.npmrc` in the folder the server was started in no
longer chooses the registry, and only a plain version number is passed on to the agent. The installer (`npx @agent360/browser-mcp install`) had the same pattern for the clients it registers on
Windows; it now looks the client up in PATH itself and runs it by its full path through System32's `cmd.exe`. The lookup
takes absolute folders only, never the current folder, its `node_modules` or any `node_modules\.bin` folder (also when the
folder is named another way, such as an 8.3 name or a junction, as long as the drive can report the folder's real path), only files and only the extensions in PATHEXT. Clients under
the folder you run it from, such as npm's global folder under your home folder, are still found, and a path with letters such
as ø works.
Reported privately by [@arasmileska](https://github.com/arasmileska) - thank you.

**Windows: the installer no longer says Codex is installed when it is not.** On Windows the installer runs clients through
cmd.exe, and a missing `codex` came back as a failed command instead of "not found", so `install` told every Windows user without
Codex "Codex is installed, but registration failed". It now looks the command up first; a client that is not there
is skipped, as on macOS and Linux.

**Choose the Chrome profile (#58, joseph-lewis).** The Chrome Web Store extension has the same id in every Chrome profile, so
the server could not tell profiles apart: with the extension enabled in two of them, commands went to one of them, and which
one could change when the other reconnected. 1.30.2 only warned, and the warning that commands had moved to another
connection came after a command had already run there. Now each installation of the extension (one per Chrome profile)
creates a random installation id once, keeps it in the extension's local storage, and sends it with its greeting, together
with a name you can give the profile in the popup ("This Chrome profile"). `BROWSER_MCP_PROFILE=<name>` in a client's MCP
config makes that client drive that profile; it works together with `BROWSER_MCP_EXTENSION_ID`. A chat is locked to the
installation from its first command, also without `BROWSER_MCP_PROFILE`, and the server never moves it to another profile
on its own: when that profile goes away, the next call says so and sends nothing, and only the call after that picks again.
If the same installation comes back in time (the extension reconnects), the chat continues without an error. A call that
was already waiting when the installation went away gets `profile-disconnected` too; it cannot reach another installation
before the agent has seen the error. A chat's first call waits until the port has been open for about 2.5 seconds before it
chooses: the extension scans every 2 seconds in each profile, and without the wait a second profile with the same name, or a
copied profile, could connect just after the choice and never be seen (measured in Chrome: 7 of 20 first calls). The margin is about half a
second on an idle machine; a profile whose scan comes later (for instance under heavy load) can still be missed by the first
choice, and the chat then stays with the profile that did connect. A port released
after the chat's last tab closed keeps the lock; for an extension before 1.31, which reports no installation, it is released
as in 1.30.2. Renaming in the popup greets every connected server again with the new name; no connection or running call is
dropped, and a chat that already drives the installation keeps driving it. The name and the id are labels to choose by, not
credentials: the greeting is not signed, and another program on the machine can claim any name. Both appear in
`browser_about` and in the `profile-*` answers, so they reach the agent and its model provider like any tool answer (README,
Security).

**Groundwork for partitions (#20, ugbodagadave).** The server's bridge now has lanes: one listener code per lane, one map of
pending calls where each call is bound to the connection it was sent to, `terminate` taken only from the lane's own active
connection, and one guard against messages that are not objects. There is still one lane (the default one) and no new tool;
the partition tool from PR #20 comes on top of this in a later version, with credit. The five faults measured in PR #20's own
listener (a reply from another lane's socket accepted in both directions, `null` stopping the server, a later connection
taking over a lane, a dead connection answering only after 30 seconds) are fixed tests against these lanes.

**New answers an agent can see:**

| Answer | Where | Means |
|---|---|---|
| `error: "profile-invalid"` | every browser tool | `BROWSER_MCP_PROFILE` is set but is not a valid name (letters, digits, dot, dash, underscore, 1-32). Nothing was sent; the server does not fall back to some profile. The value is not repeated in the answer |
| `error: "profile-not-connected"`, `profile`, `connected` | every browser tool | No connected installation has the name. The call first waited for it: about 7.5 seconds, and up to about 17.5 seconds when the port opened in the last 10 seconds, as on a chat's first browser call (2.5 seconds before the first choice plus a doubled wait); `connected` lists what the server can see (at most 10) |
| `error: "profile-routing-unsupported"` | every browser tool | `BROWSER_MCP_PROFILE` is set, but every connected extension is older than 1.31 and reports no name |
| `error: "profile-ambiguous"`, `candidates` | every browser tool | Two or more connections carry the name, or the installation the chat drives or is about to drive is connected twice (a copied profile, also without `BROWSER_MCP_PROFILE`). Answered without waiting further; nothing was sent |
| `error: "profile-disconnected"`, `lost`, `connected` | every browser tool | The installation the chat was driving is gone (after waiting the same time for it to come back; at once for an extension before 1.31, which cannot be recognised). Nothing was sent. Calls that were already waiting get the same answer; the next call picks again |
| a note in the answer | the first command | Without `BROWSER_MCP_PROFILE` and with several installations connected: which one the chat now drives, and that it stays with it |
| `installations`, `installations_note` | `browser_about` | The installations connected to the chat: `profile`, `instance`, `version`, `driven` (at most 10) |

All of these errors have `sent: false` and `isError: true`. The 1.30.2 note "commands now go to another one" is gone. The
warning about the same extension connected more than once now only appears for connections that report no installation:
one that greeted without an installation, or one that still has not greeted 3 seconds after connecting (an extension before
1.28 never greets). A connection that has just opened and not greeted yet does not count, neither in the server's log nor in
the next tool answer. `browser_provide_feedback` reports a profile choice that cannot be made instead of "No Chrome extension
is connected": two profiles with the same name or a copied profile give verdict `conflict`, and for a copy the advice is to
close it or reinstall the extension in it (renaming a copy does not help, it keeps the same installation id). When a copy and
another installation both carry the name, the tool's answer and the diagnosis both give both pieces of advice, whatever
order the connections came in.

**The agent's JavaScript runs only through the Chrome debugger.** Up to 1.30.3, `browser_execute_script` first tried
`chrome.scripting.executeScript` with the code compiled by `new Function`, in the extension's isolated world and then in
the page's main world, and only then the debugger; `browser_select_frame` used only the scripting path. Chrome Web Store's
Manifest V3 rules allow code that is not in the package only through an API made for it (the Debugger API or the User
Scripts API), and only for the code that API runs. Both tools now evaluate through the debugger (`Runtime.evaluate`): in
the page's own context, so the page's globals are visible as before, and in a frame's own context for
`browser_select_frame`, also in a frame from another site (Chrome runs those as separate targets; the extension reaches
them with `Target.setAutoAttach` and flat sessions, also when nested). A returned promise is awaited, and code that was
sent is never sent again. The extension compiles no strings anywhere. Measured in headless Chrome 155 against 1.30.3 on a
plain page, a page with a strict CSP, a promise, code that throws, and same-site, cross-site and nested frames. The debugger
was already attached to the tab after `browser_navigate` in both versions, so Chrome's notice that the extension is
debugging the browser is not new. What changes for an agent:

| Before (1.30.3) | Now |
|---|---|
| `method`: `scripting-main`, `scripting-isolated` or `debugger` | always `debugger` |
| A syntax error: a tool error with a `scripting-diag` trail | `ok: false`, `error`, `name: "SyntaxError"`, `method`, `note`, like any code that throws |
| Code that throws: `ok: false` with the note "not run again through the debugger" | the same fields; the note says it is not run again |
| `browser_select_frame` on a frame with a strict CSP: `ok: false` (`unsafe-eval`) | runs |
| `browser_select_frame` with a promise: `{}` | the promise is awaited |
| `browser_select_frame` answer: `result`, `frame_url` | `frame_url` is the address of the document the code ran in (read when the mark is set), which can differ from `browser_list_frames` if the frame navigated in between; also `method: "debugger"`; `ok: false`, `error: "frame-not-reachable"`, `sent: false` and `retry` when the frame cannot be identified through the debugger (nothing is run; `retry: false` only when the extension may not run in that frame at all, where calling again gives the same answer) |
| `browser_select_frame` picks the frame Chrome's scripting API names | the extension puts a random one-time mark in that frame's document, in the extension's own isolated world where the page cannot see or set it, and the code runs only in the frame whose debugger context carries the mark, addressed by the context's `uniqueId` (a numeric context id can be reused by another process after a navigation); address, order and position play no part. Two frames with the same address, `about:blank` frames written with `document.write` and frames in open or closed shadow roots are each reached, and frames are never mixed up; a frame whose document is replaced while the call looks for it is not reached (`retry: true`), so a frame that reloads every second or faster may need several calls. The mark is removed afterwards, without holding up the answer |
| A promise on a page with a strict CSP (debugger path) waited at most 20 seconds | `browser_execute_script` and `browser_select_frame` answer within 29.5 seconds of the extension receiving the call (the server's 30-second limit minus half a second for the answer); the agent's code may wait for what is left after the tab and frame are found, on every page. If the time runs out first, the answer says whether the code was sent: `ok: false`, `error: "call-timeout"`, `sent: false`, `retry: true` when it was not (it is then never sent), or "MAY already have run" when it was |
| Chrome refuses the debugger (enterprise policy, cancelled notice) and the page allows `eval` | the call fails and says the code was not run; there is no fallback through script injection |
| The popup's action log highlights `execute_script` but not `select_frame` | both are highlighted, since both run the agent's JavaScript (alongside `get_cookies` and `get_local_storage`) |

**Manifest and privacy policy.** The unused `activeTab` permission is removed, and the short description says what is
true: the agent *can* ask you for a 2FA code or a decision, and the tools work with MCP clients (not "any client"). The
privacy policy says what the code does: Browser MCP does not read Chrome's history, but `browser_list_tabs` returns the
addresses and titles of the session's tabs to the AI client; the agent's JavaScript runs only through the Debugger API;
answers in `browser_ask_user` go to the AI client, and the page's own listeners can see the keystrokes typed there; and
the Chrome Web Store Limited Use statement.

## 1.30.3 (2026-10-15)

**`browser_navigate` and "Leave site?" (#69).** 1.30.2 said this would come in a later version; it is fixed here. Before,
`browser_navigate` in the current tab answered with the old address and no error when the page asked "Leave site?", and
the prompt stayed open, so the tab did not respond until the user answered it in Chrome. Now one part of the extension
watches the tab's dialogs and is the only part that answers them. When the page asks "Leave site?" after the address was
sent, the answer is Stay, unless the call passed `leave_page: true` or a `browser_handle_dialog` arming is waiting for the
next dialog on the tab; the result is read from Chrome's own report that the dialog closed, not from the reply to the
command that answered it. In the current tab, `ok: true` now means Chrome took the address and the new page was proven
loaded within about 25 seconds. The limit starts before the session's tab is looked up, and every wait after that lookup
(the page, a dialog, the CAPTCHA check) runs under it; the wait for the page ends half a second before the limit, so the
answer itself fits, and a page that finishes in that last half second is reported as `navigation-unconfirmed`. The lookup
itself is waited for to the end, because stopping it halfway could leave Chrome creating a tab with the address afterwards:
if Chrome stalls there, nothing is answered until it is done (`tab-not-responding`, or `dialog-open` for a dialog the
extension saw, when nothing was sent), and if it never finishes, the server's own 30-second limit ends the call. Success is
never answered after the limit. Every other outcome is an error with `sent` (whether the address reached Chrome) and a note
on what the agent can do. A new session's first navigate, whose tab is created with the address, is held to the same rule:
`ok: true` only with a proven load, otherwise `navigation-unconfirmed` with `sent: true`. Other new tabs (`new_tab`) and
`eget_vindue` are unchanged.

**Session guard.** Looking up the session's tab can wait on Chrome for a long time, also past the server's 30-second limit,
which does not stop the work in the extension. Each call therefore notes the session's active tab when it starts and checks
it again before acting: after every lookup of a session tab (also one that succeeds), in the search for another usable
session tab, and before creating a tab. If another call changed the active tab meanwhile (it switched to, opened or closed
a tab - closing the dead active tab counts too), the call stops before sending anything to a tab or creating or activating
one: `browser_navigate` answers `session-changed` with `sent: false`, and other tools fail with that message. Tab ids found
dead on the way may already have been dropped from the session. A call that gets past these checks before the change can
still finish its action in Chrome after the server has given up on it, as in 1.30.2.

**New answers an agent can see:**

| Answer | Where | Means |
|---|---|---|
| `leave_page` (parameter) | `browser_navigate` | Answer "Leave site?" with Leave instead of Stay. The tool text says to ask the user first (`browser_ask_user`), because unsaved work on the page is lost |
| `ok: true`, `answered_by`, `dialog_type` | `browser_navigate` in the current tab | The new page was proven loaded. A page-load report counts only when Chrome took the address and the navigation was seen starting, the tab shows the requested address, or the tab has left its old address; the old page reporting "loaded" again is not proof any more (1.30.2 took it). The same address, a fragment and a redirect are proven as in 1.30.2; a redirect back to the exact old address counts only when Chrome reports the navigation starting, which it did when measured; `answered_by` (`navigate` or `handle_dialog`) when a dialog was answered on the way |
| `error: "beforeunload-blocked"`, `url`, `answered_by` | `browser_navigate` | The page asked "Leave site?" and the answer was Stay, so the tab is still on `url`. The note says to ask the user before calling again with `leave_page: true` |
| `error: "dialog-open"`, `dialog_type`, `message`, `pending_url` | `browser_navigate` | A dialog is open on the tab. With `sent: false` nothing was sent; with `sent: true` the page opened a dialog that is not "Leave site?" after the address was sent, and it was not answered. `pending_url` is a navigation that may still happen when the dialog is answered |
| `error: "navigation-in-progress"`, `op_id` | `browser_navigate` | Another navigate is still working in the tab, Chrome has not yet taken an address sent before, or an earlier answer to a dialog on the tab has not been confirmed (it could land on this call's dialog; then `op_id` is null and the note says so). Nothing was sent. The hold on an unconfirmed answer lasts until Chrome answers, the debugger detaches or the tab closes; `browser_reattach_debugger` releases it |
| `error: "tab-not-responding"` | `browser_navigate` | Chrome did not answer on the tab before anything was sent: a busy page, or a dialog Chrome does not show the extension (one that opened before anything listened). A dialog the extension saw open meanwhile gives `dialog-open` instead |
| `error: "navigation-failed"`, `detail` | `browser_navigate` | Chrome refused the navigation. Before, a refused address could come back as an answer with the old address |
| `error: "dialog-unconfirmed"` | `browser_navigate`, `browser_handle_dialog` | A dialog was answered, but Chrome did not report it closed within 5 seconds, or the debugger left the tab. Nothing more is sent |
| `error: "navigation-unconfirmed"`, `may_complete_later`, `pending_url` | `browser_navigate` | The address was sent, but no load was proven in time (about 25 seconds: the wait ends half a second before the limit, so the answer fits inside it); the navigation may still complete later. A download or an address that answers 204 never loads a page and ends here too; `pending_url` then stays until a later navigate is proven or a "Leave site?" closes, so it is not proof that Chrome still has a navigation waiting. A dialog that opens after that is answered only by a `browser_handle_dialog` arming that is still valid; otherwise nobody answers it: the next call answers `dialog-open` with `pending_url` |
| `error: "tab-closed"` | `browser_navigate`, `browser_handle_dialog` | Chrome no longer has the tab: it was closed while the call was waiting. A tab that moves to a page the debugger cannot stay on (`chrome://`, the Chrome Web Store) is still there and is not reported as closed |
| `warning` | `browser_reattach_debugger` | A dialog the extension saw open was on the tab. After reattaching, the tools cannot answer it, so the user has to |
| `error: "session-changed"` | `browser_navigate` | Another call changed the session's active tab while this one waited for Chrome; nothing was sent. Other tools fail with the same message |
| `captcha_checked: false` | `browser_navigate` | The page loaded, but the CAPTCHA check did not finish inside the 25 seconds, so it was skipped; this is not "no CAPTCHA" |
| `error: "dialog-being-answered"` | `browser_handle_dialog` | `browser_navigate` or an earlier `browser_handle_dialog` is answering the dialog on screen, or an earlier answer on the tab has not been confirmed by Chrome |
| `action` from Chrome's report | `browser_handle_dialog` | A dialog the extension saw open and nobody is answering is answered at once, without waiting for an arming; `action` (`accept` or `dismiss`) is what Chrome reported when the dialog closed. An arming's answer, which a click waits for, now also comes from that report |

These errors are also errors to the MCP client (`isError: true`), so an agent does not read `ok: false` as a call that went through.

## 1.30.2 (2026-10-14)

**Tool texts that match the code, clicks that say when they could not land, and the pull requests from
John H.**

**New answers an agent can see:**

| Answer | Where | Means |
|---|---|---|
| `error: "covered"`, `covered_by` | `browser_click`, `browser_double_click`, `browser_right_click`, `browser_hover`, `browser_fill` with a text selector, a custom dropdown's trigger or option in `browser_select_option` (for the option with `trigger_clicked: true`: the list may still be open) | The mouse would not reach the target at its center: an element lies in front of it, the target does not take clicks there, or (for click, double-click, fill and select_option) a different control inside it would get the click; `covered_by.outside` when the center is outside the visible page. Found before the mouse is sent, nothing is sent. When the cover appears after the target was found, the remaining presses and clicks are stopped at the window, before any element of the page gets them (the element in front may still see the mouse move over it, and a release the page moves elsewhere is let through); because a listener on the window itself still gets them, and the first ones may already have reached the target, the answer is then `landed: null` with `maybe_landed: true`. A release that the page moves elsewhere after the press reached the target (a menu that opens on the press, a slider that captures the pointer) is let through, and the answer is at most `maybe_landed`. Before, `browser_click` answered `ok: true` when the click hit an overlay |
| `error: "field-is-readonly"`, `error: "field-is-disabled"` | `browser_fill` | A disabled field is named before typing; a read-only one only when the text did not land, because some fields are read-only until they get focus (#56) |
| `action`: `tab_closed`, `replaced`, `navigated`, `removed_by_page` | `browser_ask_user` | How a question ended other than with an answer or a timeout (#62) |
| `error: "file-access-off"`, `file_access` | `browser_upload_file`, `browser_drop_file` | Chrome answered "Not allowed" for the file, and the switch "Allow access to file URLs" is off (`file_access: false`) or Chrome could not tell (`file_access: null`, and the note calls the switch the usual cause). If Chrome says the switch is on, Chrome's own error is kept |
| `cleared_by_page`, `seen_in_field`, `input` | `browser_upload_file`, `browser_drop_file` | The field is empty afterwards, but the page's change handler saw the file in it: X and Facebook empty the field after reading the file, and a page that rejects a file can too, so check the page before attaching again. `input` describes the field that got the file (#67) |
| `other_file_inputs` | `browser_drop_file` | No file input at the target and no file chooser opened when it was clicked: the page's other file inputs, none of which got the file, each with a `selector` that matched that input alone (null when none did) (#67) |
| `error: "tab-not-responding"` | `browser_handle_dialog` | Chrome did not answer on the tab, for instance because a dialog is already open, which cannot be answered from here; the note says what can be done (#69, in part) |
| `error: "window-covered"` | `browser_screenshot` | Chrome produced no picture, usually because its window is covered by other windows. Chrome is not raised for it any more; with `bring_to_front: true` (only after asking the user) it is raised and stays in front |
| `visibility`, `windowFocused: null` | `browser_switch_tab` | Chrome is not brought in front of the user any more (`windowFocused: null`); the tab is still made active in its window, and `visibility` says whether the page is hidden. `bring_to_front: true` also brings the window forward, and is only for after asking the user |
| `shortcut` | `browser_press_key` | The editing command sent with a ctrl or meta key: `selectAll`, `copy`, `cut`, `paste`, `undo` or `redo`. `landed` says the page got the key, not what the command did (#68) |
| `error: "no-rows"` | `browser_extract_list` | The selector matched no rows with text. Before, the answer was `count: 0` with `reached_end: true` |
| `scroll_method`, `note` | `browser_extract_list` | Whether the list was scrolled with wheel events or a script, and why; in a hidden page, why `reached_end` is false (#11) |
| `eget_vindue: false`, `advarsel` | `browser_navigate` with `eget_vindue` | The tab did not end up in its own window; `windowId` is the tab's real window |
| a viewport note next to the image | `browser_screenshot` | The CSS viewport and devicePixelRatio for `browser_click_xy`, when Chrome reports them in time (#55) |
| `worked` | `browser_provide_feedback` | The route that did work in the end |
| `extension_connections`, verdict `conflict` | `browser_provide_feedback` | Several open connections from the same extension, for instance one per Chrome profile (#58) |

**Clicks.** A text selector looks inside an open modal dialog first (also inside open shadow roots; of
several, the one on top where they overlap), so `click text=Add` presses the dialog's button, not the page's behind it. The
debugger path and the script fallback find their target with the same function. A covered answer found before the
press moves no mouse; its note says what lies over the target and, when an earlier mouse action may have opened it (a tooltip
or a menu), to move the mouse away with `browser_hover` and try again. The mouse events are bound to the target that was
found: each one at the click point is judged on the element that gets it, and only that very event reaching the target
counts as proof (for a field clicked through its label, the field's own click, only when the label's click was not
cancelled, and once; around the target, only its own control frame (a button, link or summary, or an element with a button, link, menu item, option, tab, checkbox, radio or switch role), not a container that listens for its children, and for a field, a button or any custom element (a tag name with a hyphen, as every form-associated custom field has) as the
target, not even its own box: only an event that reaches the target itself, so a custom icon whose click only reaches the button around it is `maybe_landed`); a click stopped on the way, a target the page replaces during
the click, a dialog that holds the page while the click is read, or no event at all gives `maybe_landed`, not a yes. A real mouse at the same point at the
same time cannot be told apart from the tool's. A label whose center lies on interactive content inside it (as the HTML standard defines it: a link with an
address, a button, a field), or on anything else clickable in it (a link without an address, an element with a button role or an
`onclick`, whose own handler can cancel the click unseen), counts as covered by that element, because a click there does not
activate the label's field, or may not; anything inside the label's
field is the field's own, and so is an element around it that is not itself an action (or is a box with a checkbox,
switch or radio role), and a box with such a role right next to the label's field when the field itself is hidden (a 1x1 or
non-displayed stand-in input, as Base UI and sr-only patterns draw it) and it is the only such box in the nearest label around it, which must be that field's (a box inside a closed shadow root cannot be seen, so it is not counted); next to
a visible field, further from a hidden one, with a second such box in that label, or with no label of that field around it, such a box is another control. That is a rule about the page's structure, not
proof of ownership: a separate control with such a role that is the only one in its label and sits right next to a hidden
field counts as that field's own. With a label that has a field as the target, only the field's own activation
click, counted when it reaches the field, counts as proof: a click on the label that a page listener cancels, or an
activation stopped on the way, is `maybe_landed`, not a yes; when the target lies inside a label whose field is outside
the target (text in a label), that label's activation click to its field is let through and not counted as proof, as
a mouse would send it;
for any other target that takes clicks itself, anything clickable inside it at its center (a link, a button, an element
with a button role or an `onclick`, such as a delete button on a card) counts as covered by that control; for a passive
container (a list item, a card that is not a button) its own link (an `a` with a real address, without a button role or
`onclick`) is its action, and only a button or other action inside it counts, also one around a link however many link
layers lie between, also across an open shadow root and through a slot. An element with a link role that is not an `a`, an `a` with a role
other than link, and an `a` without a real address are actions, not plain links, since a script handler on them cannot be
seen; no real address means none, `#`, `javascript:` (read as the browser reads it, so a tab or line break inside does not
hide it) or a fragment whose target is not on the page, such as `#!` or `#0`, or is the link itself or something around
it; the target is looked up as HTML does (the fragment as written, then percent-decoded, then `top`). The address is
resolved as the browser resolves it, so a link to the same page that differs only in its fragment (`/orders#!`) counts
as a fragment, and a hash route with a path (`#/orders/7`, `#!/orders/7`; not `#/` alone) is a real address. A link that is only a fragment (`#!`)
is read against the page itself, also when `<base>` points elsewhere: such links are placeholders in practice, so this is
a deliberate refusal (a real mouse would load the base page). A web component's own button - a control in its own
shadow root whose box (the rectangle around it) covers at least 90% of the component, button or link, as `ion-button` and `sl-button` draw it - is the
component's action, not a control inside it, and so is an action around it that also covers 90% of the component; a
smaller button inside a component (a delete on a card component), a smaller action around that control, or interactive
content in a checkbox component's own label (a link, a field, a video, but not the box itself), is. A delete
link with a real address (rails-ujs `data-method`), with a fragment whose target is elsewhere on the page, or with
`#top`, cannot be told from a plain link. A field or
other control whose center lies on a button around it is covered by that button: the click would go to the button, and
whether the button changes the field cannot be told. A text selector picks a clickable child only when the text is in it,
so `text=Ordre 7` on a card no longer picks the card's first button (1.30.1 did, and a delete ran); a text next to an
icon button with no text of its own now clicks the row, not the button. A text selector still picks the innermost element
whose text contains it, so on a card whose delete button reads "Slet Ordre 7", `text=Ordre 7` picks that button. Hover and right-click do not click a control inside the target, so for them only something in front
of it is cover; enter events on the target's ancestors are part of the hover. Inside a closed shadow root the guard
cannot see which control gets the click. If the guard cannot be set up in the page, no press or click is sent and the answer says
so (1.30.1 clicked without it). `browser_select_option` goes on to the option only when the trigger's press is
shown to have reached the trigger, or its click landed; otherwise, and when the trigger's click opens a dialog, no option is
clicked, and the answer says so.
A target that had to be scrolled into view is measured again without scrolling, 100 ms apart, until two measurements
agree (at most three times; pushed out of view meanwhile, it is scrolled into view again), so a header that turns fixed on scroll does not move the click to another row. A press that lands in an iframe -
the target itself, or one inside it such as a payment frame in a wrapper - goes into the frame, where the page around it
cannot see it: the answer is `landed: null` with `maybe_landed: true` and a note to check the frame, and no synthetic
click follows; a frame that came in front of the target is `covered`, also with `maybe_landed`. 1.30.1 answered
`ok: false` and sent a second, synthetic click, after the button inside the frame had already been pressed.

**`browser_ask_user`** fails at once, and shows nothing, on Chrome's error page or about:blank, instead of
activating the tab, posting a notification and failing with Chrome's own text. The notification of a
question that ends is cleared once it exists. The prompt is drawn in the extension's isolated world in a
closed shadow root, a prompt without fields is a card the user can drag aside, and a prompt with fields
is bound to the page's origin (or a local file's path) (#61, #62).

**`browser_extract_list`** scrolls with real wheel events in the active tab, also at the bottom, so a
feed that loads on wheel loads (#11). A hidden page (a background tab) gets no scroll events,
IntersectionObserver callbacks or animation frames, so a list that loads or renders while you scroll stops at
what is already there; then `reached_end` is false and `note` says why. `reached_end` is true only when the
list stood at its bottom in a visible page with no new rows, growth or movement for `stable_rounds` rounds in
a row.

**`browser_fetch`** can reach HTTPS addresses (the extension's own content security policy blocked every
outside address, also in 1.30.1). It sends no browser cookies and stores none from the answer, also not
to 127.0.0.1, where 1.30.1 did: pass a token in headers.

**From the reports in #67-#70.** `browser_drop_file` no longer hands the file to the first file input anywhere on the
page when there is none at the target: it uses the target if it is a file input or a file input inside it, and otherwise
clicks the target and fills the file chooser that opens, so an
"Add photo" button that makes its own field gets the file, not a field that belongs to something else. The file chooser path is
judged by the field afterwards, like the other paths, instead of answering yes on Chrome's receipt (#67).
`browser_press_key` with ctrl, meta or alt types no character, sends the key code for letters and digits, and sends
select all, copy, cut, paste, undo and redo as Chrome's own editing commands (with shift, only z: redo). Before, Ctrl+A typed "a" on Windows, did
nothing on macOS, and answered `landed: true` (#68). `browser_handle_dialog` on a tab behind a dialog that is
already open answers `tab-not-responding`, with what can be done, instead of a bare CDP timeout, and a mouse or key timeout
also names an open dialog as a possible cause. `browser_navigate` itself still waits and reports the old address, without an error, when the page
asks "Leave site?", and the prompt stays open, so the tab does not respond until the user answers it in Chrome;
answering that prompt comes in a later version (#69, in part). A text selector prefers a visible clickable match to a hidden copy; `browser_fill` reads a
contenteditable as lines, so multi-line text that landed is no longer reported as `differs`; and `browser_screenshot`
judges a path by the operating system's own canonical path, so a different letter case, a Windows short name such as
`RUNNER~1`, or macOS's `/var` for `/private/var` no longer counts as outside the working directory (#70). `browser_switch_tab` and `browser_screenshot` no longer pull
Chrome in front of the user: `browser_switch_tab` brought the window forward on every call, and a screenshot of a covered window raised
Chrome and left it there, so agents that switched tabs often kept taking the screen. Both now stay put unless the agent
passes `bring_to_front: true`, which the tool texts say is only for after asking the user. Input that may need Chrome in front
(key presses, hover, coordinate clicks) can then answer that it did not land, as before, and the switch_tab answer says to ask;
`browser_extract_list` on a hidden page and the server's instructions to agents say the same, so an agent is not sent round
in a loop. The
server's instructions to agents also no longer say that `browser_drop_file` falls back to the first file input on the page.

**Several Chrome profiles.** With the extension enabled in more than one profile, the next tool answer
(also an error answer) and stderr say how many connections are open and that the server cannot tell which
profile it drives (#58). When the connection the server was driving closes and another takes over, the next
answer says so. Routing to a chosen profile is not in this release.

**`eget_vindue` keeps its tab in its own window.** Before, the tab was moved back into the session's
first window, and the answer still reported the new one. **Corrected:** the 1.30.1 notes say Chrome
"often refuses" focus, and the 19 September measurement said a window without focus gets no input.
Both read that answer, so they probably measured a background tab. Whether a window without focus gets
input in desktop Chrome is unmeasured.

**Also:** `browser_fill` skips Backspace in a field known to be empty (#54); `browser_navigate` with
`new_tab` uses the session's empty placeholder tab (#57), and a new session's first `browser_navigate` opens its tab
with the address directly, so an empty about:blank no longer opens first; `click_grid` takes `grid` (3 or 4); agent-facing
answers that were still in Danish are English (#43); a call over a connection that dies is rejected at
once (#45); `browser_extract_token` answers `Unknown provider` also for a name like `constructor`, and a
tool name like that is an unknown tool; the response-time check ignores bot pull requests.

## 1.30.1 (2026-10-07)

**Pairing is withdrawn, and a new install could get a bridge that never connected. This release
is those two, and the faults found on the way.**

**Pairing (1.30.0) is taken back.** 1.30.0 shipped an optional pairing key so one Chrome profile
takes commands from one server. It did not work - and when we fixed that, a review measured that
it still kept nobody out:

- The extension sent its key in the handshake to any server listening on a port in its range, and
  accepted the same key back as proof. A program on your machine could pair itself by repeating it.
- With only one profile paired, that profile could lock onto the other profile's server and refuse
  every call it made.
- The 1.30.0 extension could never read its own key (an offscreen document only has
  `chrome.runtime`), so setting `BROWSER_MCP_TOKEN` - as the popup told you to - locked you out.

A safety feature that keeps nobody out is worse than none. It is gone from the popup, the extension
sends and requires no key (also not one 1.30.0 stored), and the server ignores `BROWSER_MCP_TOKEN`
and says so when it starts. It will come back redesigned. **The bridge is local and
unauthenticated:** any program running as you on the same machine can connect to it, as before 1.30.0.

Kept from that work, because it holds on its own: a connection can no longer answer a command it
was never sent. Replies were matched on the command id alone, and ids count from 1, so any socket
could guess one and return a forged result. Each pending command is now bound to the connection
it went to.

**A new install could get a half-dead bridge, "Not connected" for good.** Three callers could
build the bridge at the same time, and on a fresh install the install event closed it while
another caller was still building it. The bridge then existed, reported the right ports, and
every call to the server hung. It hit exactly the person installing today; existing installs
never saw it. The bridge is now built one at a time, and a fresh install no longer closes it.
"Reconnect" and extension updates close and rebuild it in the same queue, so they cannot close a
bridge halfway through loading. Known limit: if Chrome ever leaves a build hanging, both the
heartbeat and "Reconnect" wait behind it, and recovery is not guaranteed - an attached debugger
keeps the extension's background worker alive. Reloading the extension in chrome://extensions
clears it.

**Four characters could stop the server.** The text `null` is valid JSON; the next line read
`msg.type`, and the process died. Any program on the machine could send it without saying hello.
Only objects are treated as messages now, on both sides of the bridge.

**One hanging probe could stop the extension finding servers until Chrome restarted.** The
scan lock was released in `finally`, which never runs if a probe never settles - and Chrome can
freeze an offscreen document mid-probe. The lock is now released after 15 seconds (counted from
when the document runs again, if Chrome froze it), and a port with a call still in the air is not
probed again, so the valve cannot stack connections until Chrome's per-host limit is used up. Known
limit: a port whose old call never settles stays skipped until that call ends.

**`eget_vindue` can place its window.** `vindue_x`, `vindue_y`, `vindue_bredde` and
`vindue_hoejde` position the new window, and `fokuser` asks Chrome to give it focus. Chrome often
refuses. When it does give focus, it is exclusive: whatever the person types goes to that window,
even on another display - use it only on a machine nobody is typing on. A position that is not a
number now refuses to open the window instead of letting Chrome put it in front of you (text such
as `"-1920"` is read as a number), and focus without a position warns.

**`eget_vindue` reported what it was asked for.** It answered `fokuseret: true` when Chrome had
refused focus, and gave back the coordinates we requested rather than where the window landed.
It is the one feature whose job is to keep a test run off the user's screen, so the echo read as
permission to continue. The reply now carries the measured position, what was asked for, whether
they match, and a warning when they do not.

**Also:** a controlled `<select>` goes through the prototype's value setter, as five other paths
in the same file already did. See the retraction on /learn/tools-that-lie - this was a
precaution, not a fix for a bug we could reproduce in React.

**Node:** the package now asks for Node 20 or newer - the versions it is tested on (20, 22, 24).
It said 18, which was never tested.

**Credited:** @DorianChn moved the two select suites onto one shared page model (#28), so a
change to what the extension reads from the page lands in both tests instead of one.

## 1.30.0 (2026-09-20)

### The agent-facing answers are now in English

Every message, error code and response field that leaves this server was in Danish -
the language the project is written in. An agent reads them fine; the **person** on the
other end does not. Browser MCP is the browser tool that stops and asks you, so the
agent quotes those answers back to the user in Codex, Cursor or Cline. The first errors
a new user meets - "the port was opened N seconds ago and the extension has not
connected yet" - were the worst affected.

Nothing changed about behaviour, verdicts or honesty. Only the words.

**Renamed response fields.** If you branch on these, update:

| Before | Now |
|---|---|
| `maaske_landet` | `maybe_landed` |
| `vaerdi` | `value` |
| `faktisk` | `actual` |
| `forventet` | `expected` |
| `afviger` | `differs` |
| `uaendret` | `unchanged` |
| `uvist` | `unknown` |
| `uverificeret` | `unverified` |
| `ramme_hoerte_ikke` | `framework_did_not_hear` |
| `vedhaeftet` | `attached` |
| `navigerede` | `navigated` |
| `hjul_fejl` | `wheel_error` |
| `start_ukendt` | `start_unknown` |

**Renamed error codes.** `feltet-er-tomt` → `field-is-empty`, `feltet-viser-andet` →
`field-shows-other`, `feltet-fordoblet` → `field-doubled`, `feltet-toemt` →
`field-cleared`, `filen-blev-ikke-vedhaeftet` → `file-not-attached`,
`soegetekst-blev-ikke-leveret` → `search-text-not-delivered`, `tasten-blev-ikke-leveret`
→ `key-not-delivered`, `dobbeltklik-blev-ikke-leveret` → `double-click-not-delivered`,
`hoejreklik-blev-ikke-leveret` → `right-click-not-delivered`, `hover-blev-ikke-leveret`
→ `hover-not-delivered`, `klikket-aabnede-ikke-listen` → `click-did-not-open-list`,
`scroll-mislykkedes` → `scroll-failed`, `scroll-uvist` → `scroll-unknown`,
`domaene-ikke-i-sessionen` → `domain-not-in-session`, `domain-mangler` →
`domain-missing`, `cookie-lager-ukendt` → `cookie-store-unknown`.

`landed`, `fallbackFired` and `detached` are unchanged - they were already English.

### When the answer is honestly "this is not in a browser"

The server's instructions now tell the agent what to do when the thing being asked for
is not in a web page at all - a desktop application, an OS-level dialog, the native file
picker. No browser tool reaches those. If the agent also has desktop-level tools in the
session (an OS automation MCP server such as computer-mcp), that is the right tool for
that step.

The line says explicitly what it does *not* cover: a background tab, a React-controlled
field and a CAPTCHA are all solved by the browser tools themselves. Of the 26 walls
these tools answer with, exactly one family is genuinely outside the browser.

### Optional pairing: one Chrome profile, one server

> ⚠️ **Retracted on 21 September.** Both promises in this section were false in the shipped
> 1.30.0, and we found it by having two models read the code rather than by testing it.
> The extension could never read its own key: it looked in `chrome.storage`, and an offscreen
> document only has `chrome.runtime`, so the lookup threw, the error was swallowed, and the
> handshake went out empty. Anyone who followed the popup's own instruction was locked out for
> good. And the key kept nobody out either: it was only checked inside the `hello` branch, so a
> program that connected and never said hello skipped the check entirely and could be served
> tool calls. That is precisely the hole the feature was built to close.
>
> ⛔ **Withdrawn in 1.30.1.** A later review measured that even with both halves fixed, the key kept
> nobody out (it was sent to any server in the port range and accepted back as proof). Pairing is
> gone from the popup, the extension and the server; see 1.30.1.

Set `BROWSER_MCP_TOKEN` on the server and type the same key into the extension's popup,
and that profile only takes commands from that server - and ignores any other program
that connects to the local bridge. Leave it unset for the default: no key, no setup.

Specified by **roth-arasys** in #10, down to the opt-in shape and the zero-config default.
Two things ended up different from the request: the variable is `BROWSER_MCP_TOKEN` rather
than `AGENT360_TOKEN`, to match the two that already exist, and changing the key drops open
connections immediately instead of at the next browser restart. The pairing is also mutual -
the extension executes nothing until the server has acknowledged with the same key - which
covers the local-process case roth-arasys and I agreed an opt-in token would otherwise miss.

### Credited

**JADRT22** posted a minimal single-file React 18 form on #19 that isolated the case where the
DOM value is right and the framework has not heard it. That repro is what `framework_did_not_hear`
was built against, and it was missing from the 1.29.2 entry - an oversight, not a judgement.

### Fixed

- `browser_fill` promised a field it did not send. The server's instructions say "read
  `actual`" when `differs` is true; the common code path answered `value` and no
  `actual` at all. Both names are now on every answer.
- A timeout was recognised by matching the text of its own error message, in four
  places. Translating that message would have silently switched off `maybe_landed` and
  the warning against repeating blindly. The timeout now carries a flag.

## 1.29.2 (2026-09-18)

One class of bug, found an hour after 1.29.1 shipped: tools that answered yes because Chrome had **acknowledged** a command rather than because the page had **received** it. Every route that carries that mistake is closed here - every CDP command in the extension that acknowledges without promising delivery was swept, and there are exactly two. Every fix below was written test-first and checked with a mutation test, and the whole release was verified against a real Chrome: 52 checks, 40 of 40 tools, zero failures.

Two related failures are **not** closed, and are named rather than implied: `browser_fill` can set a value that a React-controlled field does not react to (the open half of #19), and `browser_execute_script` cannot run on a strict-CSP page when the debugger is also unavailable. Both are written down with the measurement attached.

**`browser_fill` now says so when the framework did not hear it.** The value still does not reach a React-controlled component - that half is open - but the tool no longer reports a bare success because the DOM shows the right text. React keeps a `_valueTracker` on the element and updates it when it has processed the change; if the tracker and the field disagree, the framework provably did not hear, and the answer carries `ramme_hoerte_ikke` with the remedy. An element without a tracker is not framework-controlled, and there the DOM value is the whole truth. This is a mechanism, not a name check: a library can be renamed in a production bundle, but two values out of step cannot hide.

**Nine tools answered yes because Chrome acknowledged the command, not because the page received it**

`browser_press_key` was the one that lied. In a tab you are not looking at, Chrome accepts `Input.dispatchKeyEvent` and returns without an error, but never delivers the key. The tool reported `ok:true` on a key that never arrived. Measured live against a known-true control: in a visible tab the Enter landed, in a background tab nothing landed and the answer was still yes. That is the exact bug class 1.29.1 was released to remove, and it was in the tool itself. Session tabs are created in the background, so it was the default state.

The mouse is different, and that is why it escaped: in a background tab mouse events *hang*, so the 1.5 second deadline made the answer honest by accident. Keys are acknowledged, and nothing caught them.

- `browser_press_key` now measures delivery. A one-shot listener is placed in the extension's own world before the key is sent, so the page can neither see nor remove it, and a page that stops event propagation cannot hide the delivery. Three answers instead of one: the key landed, it could not be read (`maaske_landet`), or nothing received it, with the remedy in the message. There is deliberately no script fallback: an event dispatched from a script is not trusted by the browser, so Enter would not submit a form and Space would not scroll. Half an Enter is worse than none.
- `browser_hover`, `browser_double_click` and `browser_right_click` returned `ok:true` unconditionally. They now measure whether `mouseover`, `dblclick` and `contextmenu` actually reached the page, and `double_clicked` is no longer claimed when it did not.
- `browser_fill` with a `text=` selector typed and returned success without reading the field. It now reads it back: an empty field is a failure, a different value says the page reformatted it.
- `browser_scroll` reported the numbers it was *asked* for. On a page that cannot scroll it claimed 600 pixels. It now reports the position the page is actually on, and says so when nothing moved.
- `browser_upload_file` and `browser_drop_file` were found by sweeping every CDP command in the extension that acknowledges without promising delivery. Both returned `ok:true` the moment `DOM.setFileInputFiles` came back, without ever looking at the field. A path that does not exist, an `accept` filter that rejects the file type, or the page's own change handler clearing the field all leave an empty `FileList` behind a reported success. Both now read the field back and report the names actually attached, say so when the field took fewer files than were sent, and fail with the reason when it is empty.
- `browser_fill` with an ordinary CSS selector - the most used path of the most used tool - never looked at the field at all. It types with `Input.insertText`, reads the field once to decide whether to fall back, and when the fallback types the value character by character with `Input.dispatchKeyEvent` it stops there. If those keys are not delivered either, nothing throws and the caller is told the field was filled. Both branches of `fill` now share one verdict: the value that is actually in the field, an empty field is a failure with the reason, a different value says the page reformatted it, and an unreadable field says so instead of guessing.
- `browser_set_combobox` answered `ok:true` for an empty list of values, having touched nothing. The guard tested `!params.values`, and an empty array is not falsy.
- `browser_set_combobox` threw away the one measurement it already had. The route to a dropdown starts with a click that opens it, and `debuggerClick` already reports whether that click reached the page - the same rule `click`, `click_xy` and `select_option` share. If it did not, the search text went into whatever field had focus, and three seconds later the answer blamed the site for having no options. A measured no now says so; an unknown still goes the long way.
- `browser_set_combobox` also blamed the page for something it was never asked. When the dropdown never appeared it answered `no-options-rendered`, but the route there runs through two commands that are acknowledged without being delivered. It now reads the field after sending the query: if a real input is still empty, the search text never arrived, and the answer says that instead of pointing at the site.
- The proof apparatus had a false *yes* of its own, and it was the worst one here. A frame that reports "my marker is gone" was read as "the page navigated, so the event landed" - but a frame that never *had* the marker answers exactly the same, and frames appear constantly: ads, tag managers, reCAPTCHA, embedded video. One ad iframe loading between the arming and the reading turned "nothing landed" into `landed:true` for hover, double-click, right-click and press_key. Only the main frame losing its marker is a navigation now; a sub-frame's is noise and counts for nothing.
- `browser_click` had one branch left over from before the class was closed. When Chrome refuses the debugger entirely, the tool falls back to a script click - and that branch returned a bare `ok:true`, with the comment "same answer as 1.29.0". Measured against the Stripe dashboard on 17 September: after an hour of `Debugger attach failed ... ghost`, "Create key" was reported clicked and the page had not changed. The neighbouring branch eight lines below already demanded proof. It now gives the same third answer the rest of the class gives: the click was sent, the effect is unverified. Deliberately not a failure - a menu that opens on mousedown looks like "no effect", and reporting that as failed makes the agent click again and close it.
- `browser_select_option` judged a native `<select>` on a fingerprint of the page: the option count plus the **length** of its text. Hronom, who maintains a competing project, ran our own Chrome stub against a synthetic page and published fifteen observations on #19. Two of them are wrong answers, and they point in opposite directions: an unrelated status going `9` to `10` changes the length, so a rejected selection was reported as landed; and an accepted selection whose label changes `Alfa` to `Beta` keeps the same length, so it was reported as rolled back. The fingerprint is now a hash, which closes the second. The first cannot be closed by any fingerprint - an unrelated change still looks like a reaction - so that branch now gives the third answer the rest of this class gives: the selection was sent, the page moved, and the movement does not prove it was the selection. Exactly what he asked for: a distinct unverified outcome that does not trigger blind replay. Found by Hronom.
- The tool description for `browser_select_option` promised that "it never reports success without the field actually changing". The code deliberately does report success in that case, because a controlled component that resets its own field and stores the choice elsewhere is working correctly. The description now says what the code does.
- A raw NUL byte sat inside `extension/background.js`. It changed nothing at runtime, but it made `grep` answer "no matches" on the largest source file in the project, silently and with a failure exit code. Every grep-based audit of that file, ours included, had been getting empty answers. It is the same character, written as an escape sequence.
- `browser_hover` reported "not delivered" for a perfectly ordinary sequence. Blink fires `mouseover` only when the element under the cursor *changes*, so hovering something you just clicked, or hovering twice, produces only `mousemove` - and the proof was listening for `mouseover` alone. This one has a history worth recording: it was raised as a guess on 13 September by a reviewer who could not measure it, so it was not fixed. Instead the guess was written into the release gate as a check. The first real run of that gate, on 18 September, failed exactly there. The proof now listens for both.
- Two fixes point the other way, at false *failures*. A tool that wrongly reports "not delivered" makes the agent repeat the action, and an Enter that already submitted a form submits it twice. The proof now counts how many frames were armed and only reports a definite no when that many answer; fewer means unknown. And the key proof no longer judges on the *last* key seen, so a person typing in the same tab can no longer turn a delivered keystroke into a reported failure.

**Release process**
- The check that downloads the published package gave npm 45 seconds. npm itself says a publish "may take a few minutes to become available", and that killed a release that had in fact succeeded: it stopped before the MCP registry with npm and GitHub already out. Now six attempts over three minutes.
- One test changed colour with the speed of the machine it ran on, and failed on the fast ones. The Windows job had never been able to run at all.
- The flow gate swallowed its own tab switches. If one failed, every mouse and keyboard step ran in a background tab and the honest "not delivered" answers looked like a regression in the tools. A failed switch now marks the whole run invalid rather than letting it read as a result.
- `npx @agent360/browser-mcp --version` printed the help text. It is the first command someone runs when reporting a bug.
- `gemini-extension.json` is in the repo, so the Gemini CLI gallery can pick the server up. It carries a version and a tool count, so it is swept by the same two passes that keep every other file honest, and a test compares both against the source.

## 1.29.1 (2026-09-13)

Every code change below was written test-first and checked with a mutation test: the fix is removed on purpose, and the test must turn red. The dependency bump, the re-rendered video and GIF, and the wording changes in the READMEs and on the site are not covered by tests - they were checked by hand.

**Which half carries which fix.** This project is two pieces: a Chrome extension and an MCP server published on npm, and a fix only reaches you when the half that carries it is updated.

- **In the npm server**, so `npm update` is enough: the path containment for `browser_upload_file` and `browser_drop_file` (an agent could reach any file on disk before), the corrected agent instructions, `browser_provide_feedback`, and what `npx @agent360/browser-mcp install` registers. (`install.sh` is a repo file, not part of the package - it reaches you by pulling the repo.)
- **In the Chrome extension**, so the extension itself has to be updated: the action log, the cookie rules, tab adoption, and the tools that used to report success without it. For a Chrome Web Store install that happens after Google approves the new version, usually 1-3 days. The npm package refreshes the copy of the extension it ships, so an unpacked install can reload it straight away.
- **The wording fixes land in three places, and not at the same time.** The README you read on npmjs.com changes when the package is published. The extension popup changes when the extension updates, so a store user keeps seeing the old text until Google approves this version. Everything on browsermcp.dev changes the moment the site is pushed.

**Known limitation: working in a tab you are not looking at**

In a tab you are not looking at, the agent can navigate, read, screenshot, run scripts, click and fill a field it finds by CSS selector. Chrome does not deliver mouse and keyboard events to a tab that is not the visible one in its window, so key presses, hover, double-click, right-click, coordinate clicks, combobox typing and filling a field found by its text fail with an error that says so, and the agent will then call `browser_switch_tab`, which brings that tab and its window in front of you. This is not new in 1.29.1, and it is less bad than before: `click` now falls back to a script and works in the background, and the failures that remain say why instead of hanging for 30 seconds. Fully hands-off background work is the goal for 1.30. Parts of it cannot be solved at all: CSS `:hover` is a state the renderer owns, a script-dispatched event is never `isTrusted`, `elementFromPoint` stops at a cross-origin iframe, and a real double-click's text selection is browser behaviour rather than an event.

**Privacy and security**
- The extension's action log stored the first 200 characters of every tool call's parameters in Chrome's local storage, including values typed with `browser_fill` (passwords) and cookie values. The log now keeps only time, tool name, session and the session's own label and colour - nothing the agent typed or read. Entries saved by older versions are removed when the extension updates, and every new write removes them too, so a tool call that happens during the update cannot write them back. Measured honestly: removing them from the log does not scrub Chrome's own storage file on disk - the old bytes can still sit in it until Chrome rewrites that file. If that matters to you, remove the extension in Chrome and install it again: that deletes the storage file itself.
- Several pages and READMEs promised that "nothing leaves your machine". What the agent reads goes to your own AI client and its model provider. The text now says what is true: it runs on your machine, and nothing is sent to Agent360.
- `browser_get_cookies` without a `domain` returned every cookie in your Chrome profile, including httpOnly session cookies the page's own JavaScript cannot see. The tool's schema always asked for a `domain`, but the extension never checked: a client that left it out got everything. The extension now refuses the call without one, and returns only cookies for the http(s) pages the session itself has open.
- `browser_upload_file` and `browser_drop_file` accepted any path on disk, so an agent could upload `~/.ssh/id_rsa`. Paths are now resolved (symlinks, `~`, `..`) and must stay inside the working directory the client started the server in.
- The agent could adopt a tab you opened yourself: a new tab with no opener in the session was treated as the agent's, which made its content readable through screenshots and page text. A tab now has to come from one of the session's own tabs.
- The server's instructions told agents that it "auto-pulls the latest code from git". It updates through npm.
- `hono` (via the MCP SDK) moved from 4.13.3 to 4.13.7, which fixes one moderate advisory.

**Tools that said something happened when it did not, or the reverse**
- `browser_execute_script`: if the page navigated away while the script was still running, the script was run a second time through the debugger. It now answers `ok:false, maybe_ran:true` and does not run it again. When Chrome refuses the isolated-world injection before anything runs, the script still runs once in the page's main world.
- `browser_get_new_tab`: a popup opened by one of the session's own tabs was refused as "not-ours" if that tab had closed in the meantime.
- `browser_click`: a ripple effect added on mousedown hid that the click itself did nothing, so the React fallback was skipped and the answer was `landed:true`.
- `browser_click_xy` / `browser_click`: a click that changed text without changing its length (for example `AAAA` to `BBBB`) was reported as not landed.
- `browser_click` in a background tab: Chrome does not deliver mouse events to a tab that is not active, so the click timed out. It now falls back to a script click and answers `ok:true` only when the page visibly reacted to the click itself; otherwise `ok:false` with `maaske_landet:true` and a hint to switch to the tab. Timeouts on mouse and keyboard input say that the tab is probably in the background.
- `browser_fill`: correct formatting by the page (`1234.5` shown as `1.234,50 kr`) was reported as a failure. When the ordinary path cannot confirm the value, the field is now read before and after. If it changed to something else, the answer is `ok:true` with `afviger:true` and the actual value. If it shows the same before and after, the answer is `ok:true` with `afviger:true, uaendret:true`, because a value that was already there and a refused value look the same. Only a field that should have been emptied but was not gives `ok:false`.
- `browser_screenshot`: a standard capture that hung and then disconnected was retried until after the server's 30-second limit. The capture now has one time budget, the `fromSurface:false` fallback is tried in time, and a slow standard capture still wins if it answers first. If both hang - which is what a fully covered window looks like - the window is raised once as a last resort inside that budget, the way 1.29.0 did, and your previous window is put back in front.
- `browser_wait_for_network`: a response body that was slow to arrive could push the tool past the server's 30-second limit. The body now gets at least the 8 seconds it had in 1.29.0 and otherwise only the time left in the tool's budget; if it does not arrive, the answer is `body:null`.
- `browser_scroll`: a scroll whose movement could not be seen is no longer reported as a failure - the answer is `ok:true` with `uvist` and the measured position. A scroll that could not be sent at all is still `ok:false`. When the mouse wheel timed out and the fallback scrolled a page with smooth scrolling, the position was read before the animation finished, and a scroll that worked was reported as "the bottom may have been reached". The position is now read again for up to a second, and a scroll that was actually sent is never reported as a failure: if the movement cannot be seen in that time, the answer says so (`uvist`) and includes the measured position.
- `browser_set_date`: a clock time could be read as the year (`02/01 20:26` accepted as 2020), and a correct date with a time zone (`02/01/2026 12:00 GMT`) was rejected.
- `browser_get_cookies`: a parent-domain cookie on another path (`Domain=.example.com; Path=/api`) was missing. Secure cookies are returned only for https pages and localhost, and an incognito tab whose cookie store cannot be identified reads nothing.
- `browser_upload_file`, `browser_drop_file` and the screenshot `path`: with the working directory `/`, every ordinary file was refused.
- `browser_set_cookies` could set a cookie on any domain, including sites the session had never opened, while `browser_get_cookies` was already limited to the session's own pages. Both now follow the same rule: the cookie's domain has to be a page the session has open, or a parent domain that page receives cookies from. The address Chrome is given is built from that page, so Chrome enforces its own domain rules, and a cookie set from an incognito tab goes to that tab's own cookie store - or nowhere, if Chrome does not tell us which store it is.
- The server's instructions now explain `maaske_landet`, `landed`, `afviger` and `uaendret`, so an agent does not repeat an action that may already have happened.
- `browser_provide_feedback` told users with an outdated extension to reload it, in the case where it knew which version they had. For a Chrome Web Store install reloading does nothing until Google approves the new version, so that advice now covers both cases and says the 1-3 day wait is expected.

**Install**
- `install.sh` (for people who clone the repo) told you to add the server to a config file Claude Code does not read, so it looked right and did nothing. It now runs the package's own install.
- The extension popup without a server showed only the Claude Code command. It now also shows Codex and points to `npx @agent360/browser-mcp install` for Cursor, VS Code and the rest.
- `npx @agent360/browser-mcp install` now also registers the server with Codex (`codex mcp add`), VS Code (`code --add-mcp`, when that version supports it) and Cursor (`~/.cursor/mcp.json`, keeping the servers already there). Clients that are not installed are left alone.

- The **Add to Cursor** and **Add to VS Code** buttons at the top of the README were images with nothing behind them. They pointed at `cursor://` and `vscode:mcp/`, and neither GitHub nor npmjs.com renders those schemes: both strip the link. They were added after 1.29.0 shipped, so the published page never carried them; this release would have been the first to. They now point at the https forms both vendors provide.
- "Restart your agent and the extension icon turns green" was wrong in sixteen places, and had been since 1.29.0 changed the server to take a port on first use rather than at startup. Worse, the icon never turns green at all: there is one icon and nothing changes its colour. What appears is a small green badge with the number of connected agents. The install pages, the site, the store text and the extension popup now say that, and the popup no longer tells a correctly installed user that no server was found.
- The port range is a setting, not a hard limit. The README now says how to run more than 20 chats at once, that the server and the extension both have to be told, and what each extra port costs your browser.

**Release process**
- The package check before publishing accepted a package that crashed on start. It now requires this server's answer to the MCP `initialize` handshake to declare a tools capability, requires the package to keep running shortly after, and runs the package with a temporary home folder so it cannot touch the real extension folder.
- A release that stopped after npm could not be resumed on the same version. It now resumes only when the version's git tag points at the code being released, and a new release refuses to start if a tag for that version already exists somewhere else - otherwise a second run could publish newer code while the tag still pointed at the old commit.
- The browser flow test required a cookie URL and upload files that the new guards reject, and it accepted an outdated or duplicate extension. It now requires exactly one connected extension whose version matches the server, and the extension sends a fingerprint of its own code files (`background.js` and `offscreen.js`) in the handshake, so the gate can see that Chrome is running the code being released - not another copy with the same version number. The fingerprint is a hash. It goes to the local server, and the server shows it in `browser_provide_feedback`, so your AI client sees it too.

- The check that downloads the published package and talks to it had no time limit. It is the last gate before the registry, and it runs after npm has already published, so a hung download would have stopped the release halfway with nothing to show for it. Each of the three attempts now has 90 seconds.

**Site and npm page**
- `llms-install.md` is published on browsermcp.dev (it returned 404).
- One row of the capability table was broken on the public page: the generator split table rows on `|` without understanding an escaped `\|`, so a measurement written as `11\|53\|...\|0` came out as nine cells in a three-column table, backslashes and all. It had been that way since 10 September. The site check now looks at table shape, which it did not before.
- The long dash is gone from everything we publish. It is the clearest machine fingerprint in written text, and it was in 102 files.
- The comparison with browsermcp.io on the website was updated with numbers re-pulled on 2026-09-11. The table in the README still carries its own date.
- The demo GIF on the npm page uses an absolute address.
- The picture shown whenever browsermcp.dev is shared said "34 tools" and named the wrong domain, and had done so since June - no text check can read a JPEG. It is now built from source (`demo-video-src`), together with a matching image for GitHub, and a test keeps the numbers in those sources equal to the number of tools in the server.
- The demo video and GIF were re-rendered from the current build. The old ones were from June, before the tool count and the wording changed; the GIF is smaller than before (1.8 MB against 2.1 MB); the MP4 grew from 2.8 MB to 3.4 MB.

## 1.29.0 (2026-09-07)

- The server no longer takes a port when a chat starts. It binds on the first browser call, retries on every call, and releases the port five minutes after the last tab closes.

## 1.28.1 (2026-08-30)

- A click on a button that opens a dialog no longer hangs for 30 seconds.
- The flow test against a real Chrome runs in the publish script and stops a release.
- Known issue at the time: after `browser_handle_dialog`, the tab could stay frozen for the next command.

## 1.28.0 (2026-08-27)

- The bridge between the extension and the server reconnects on its own after a restart and no longer tears itself down every ten minutes.
- Security: another local process could read cookies and stop the server; overlay dismissal could click "Close account" (a veto list was added); dependency advisories went to zero.
- A missing file in the npm package made every `npx` start fail; a package check now runs before anything is published, and npm is published last.

## 1.25.0 (2026-07-24)

## 1.24.0 (2026-07-23)

## 1.23.0 (2026-06-09)

- Tabs are evicted least-recently-used (at most 10 per session), and clicks reach buttons inside shadow DOM web components.

## 1.16.1 (2026-04-09)

- First release on GitHub.
