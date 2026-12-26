/**
 * Agent360 Browser MCP - Tool Definitions
 *
 * Defines all MCP tools exposed to Claude Code.
 *
 * Every tool carries `annotations` (MCP 2025-11-25) so a client can decide what needs a question first:
 *   readOnlyHint: true      the tool only observes. It changes nothing on the page, in the browser's data or on disk.
 *   destructiveHint: true   the tool can change or send something: it acts on the page, writes browser data or a file,
 *                           sends a request, navigates away (unsaved work) or closes tabs.
 *   both false              it changes only what the user sees of the session (scroll, hover, active tab, group name, emulation),
 *                           or it hands out raw session data (cookies, localStorage) or swaps the page's console functions (console_logs):
 *                           not read-only, so a client can ask, but it writes no browser data or file.
 * They follow what each handler does, not the tool's name. test/annotations.test.mjs holds the reason for every tool.
 * title is the display name a client shows the user (Anthropic's directory policy 5E); test/vaerktoej-titler.test.mjs holds it.
 * readOnlyHint: true on get_page_content, snapshot, wait, wait_for_network, network and list_frames is deliberate: with no tab in the session the
 * extension opens one inactive about:blank in the agent's own group (nothing is sent or changed); 1.37 removes that placeholder for read tools.
 */

export const TOOLS = [
  {
    name: 'browser_navigate',
    annotations: { title: 'Navigate to a URL', readOnlyHint: false, destructiveHint: true },
    description: 'Open a URL in the active tab. Pass new_tab: true only to keep the current page open; the new tab opens in the background. Error beforeunload-blocked means "Leave site?" was answered Stay: the page may hold unsaved work, so ask the user (browser_ask_user) before you call again with leave_page:true. If a load is unconfirmed or still in progress, do not send it again blindly.',
    inputSchema: {
      type: 'object',
      properties: {
        eget_vindue: { type: 'boolean', description: 'Requires new_tab. Own Chrome window, unfocused unless fokuser:true. Input to an unfocused window is unmeasured in desktop Chrome: read landed in input answers.' },
        fokuser: { type: 'boolean', description: 'With eget_vindue: ask for OS focus. focus is exclusive: what the person types lands there. Use that only on a machine nobody is typing on.' },
        vindue_x: { type: 'number', description: 'With eget_vindue: left edge in screen points, negative is left of the main display. No tool lists displays. Read placeret_som_bedt; do not count on it to stay off the user\'s screen.' },
        vindue_y: { type: 'number', description: 'With eget_vindue: top edge in screen points.' },
        vindue_bredde: { type: 'number', description: 'With eget_vindue: width in screen points.' },
        vindue_hoejde: { type: 'number', description: 'With eget_vindue: height in screen points.' },
        url: { type: 'string', description: 'URL to navigate to' },
        new_tab: { type: 'boolean', description: 'Open in a new tab (default false); an empty about:blank placeholder is used instead.' },
        leave_page: { type: 'boolean', description: 'Answer "Leave site?" with Leave, losing unsaved changes (default false). Only after the user has agreed (browser_ask_user). An armed browser_handle_dialog takes precedence.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_get_page_content',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Read page content', readOnlyHint: true, destructiveHint: false },
    description: 'Read current page text/HTML; browser_snapshot finds click targets, browser_extract_list reads long lists. Default cap: 30000 characters. If cut, truncated:true and total_chars give the full length.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['text', 'html'], description: 'Default: text' },
        selector: { type: 'string', description: 'CSS selector: read only that element. No match is an error.' },
        max_chars: { type: 'number', description: 'Cap on returned characters (default 30000).' },
      },
    },
  },
  {
    name: 'browser_snapshot',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Map page elements', readOnlyHint: true, destructiveHint: false },
    description: 'Map what you can act on in the page, to find what to click or fill: each element\'s role, name, state, href (no query or fragment), field value and a selector that browser_click resolves to that element (checked in the page). Only what is shown (plus hidden file fields), not inside frames. A password, one-time-code or card field has sensitive: true and its value is not read; a shown key has role secret and sensitive: true, never its text. A locked tab answers tab-locked-for-secret. truncated: true when it cuts. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector: map only that part (default: whole page).' },
      },
    },
  },
  {
    name: 'browser_extract_list',
    annotations: { title: 'Read a scrolling list', readOnlyHint: false, destructiveHint: false },
    description: 'Read the rows of a long or virtualised list (mail, table, feed) by scrolling it from the top. Use it instead of browser_get_page_content when only the visible rows are in the page. Identical rows are returned once. scroll_method: wheel, script or "wheel, then script". reached_end: false means rows may be missing.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector matching ONE row, e.g. \'tr\' or \'[role="option"]\'' },
        container: { type: 'string', description: 'CSS selector of the scrolling box (default: auto).' },
        max_rows: { type: 'number', description: 'Max unique rows (default 500, max 5000).' },
        stable_rounds: { type: 'number', description: 'Rounds without change before stopping (default 3).' },
        scroll_step: { type: 'number', description: 'Pixels per scroll (default 85% of the box).' },
        wait_ms: { type: 'number', description: 'Wait after each scroll, ms (default 350).' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_screenshot',
    annotations: { title: 'Take a screenshot', readOnlyHint: false, destructiveHint: true },
    description: 'Take a PNG picture of the visible area of the current tab, to see layout or images; for text use browser_get_page_content. It is in device pixels; when Chrome reports them in time, the answer also gives the CSS viewport size and devicePixelRatio for browser_click_xy. A covered window gives error window-covered.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Also save to this .png path inside the working directory (also through links); not replaced unless overwrite is true.' },
        overwrite: { type: 'boolean', description: 'Replace the file at path (default false)' },
        bring_to_front: { type: 'boolean', description: 'Raise Chrome over the user\'s screen if covered: only after the user agreed (browser_ask_user).' },
      },
    },
  },
  {
    name: 'browser_execute_script',
    annotations: { title: 'Run JavaScript in page', readOnlyHint: false, destructiveHint: true },
    description: 'Run a JavaScript expression in the page and get its value (a promise is awaited). Sees the page\'s globals; the page\'s CSP does not block it. On error dialog-open, use browser_handle_dialog; with sent:true your code opened it, so do not run it again. With sent:false (also on call-timeout and dialog-open) nothing ran: the same call is safe to repeat. If no answer comes (no-answer), the code MAY have run; it is not repeated, so call again only if it is safe to run twice.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'An expression, not statements: (() => { ...; return x; })(). No top-level return.' },
      },
      required: ['code'],
    },
  },
{
    name: 'browser_double_click',
    annotations: { title: 'Double-click an element', readOnlyHint: false, destructiveHint: true },
    description: 'Double-click an element, e.g. to open an item where two single clicks would start an inline rename. If something else would get the mouse, nothing is sent and the error is "covered" (covered_by). maybe_landed: true means the page may have reacted: check before repeating.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_right_click',
    annotations: { title: 'Right-click an element', readOnlyHint: false, destructiveHint: true },
    description: 'Right-click an element to open a menu built into the page; Chrome\'s own context menu does not open. If something else would get the mouse, nothing is sent and the error is "covered" (covered_by). maybe_landed: true means the page may have reacted: check before repeating.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_click_xy',
    annotations: { title: 'Click at page coordinates', readOnlyHint: false, destructiveHint: true },
    description: 'Click at viewport CSS pixels; only when no selector reaches the target (else browser_click). Coordinates are NOT image pixels: with css_width from the viewport line browser_screenshot returns, x_css = x / W * css_width and y_css = y / W * css_width, where (x, y) is the point in the image and W is the width the image is shown to you at.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'CSS pixels from the left of the viewport' },
        y: { type: 'number', description: 'CSS pixels from the top of the viewport' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'browser_reattach_debugger',
    annotations: { title: 'Reattach the debugger', readOnlyHint: false, destructiveHint: false },
    description: 'Recovery: detach and re-attach the Chrome debugger on the current tab. Use when click, fill or press_key time out or report ghost-attach while list_tabs still works. Refused while a dialog can be answered.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_click',
    annotations: { title: 'Click an element', readOnlyHint: false, destructiveHint: true },
    description: 'Click an element; the usual way to click. A text selector looks in an open modal dialog first. If something else would get the mouse, nothing is sent and the error is "covered" (covered_by). maybe_landed: true means it may have acted: check before clicking again. If a dialog is open, answer it with browser_handle_dialog; if it is already gone, do not answer it again.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS, "text=Click me" (any element; exact text first, then partial) or "button:text(Submit)" (by tag)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_fill',
    annotations: { title: 'Fill a form field', readOnlyHint: false, destructiveHint: true },
    description: 'Fill a form field with a value; it replaces what is there. For dates use browser_set_date, for autocomplete/combobox use browser_set_combobox. With a text selector the field is clicked first; if the mouse would not reach it, nothing is typed: ok:false, error "covered".',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector of the field' },
        value: { type: 'string', description: 'Value to fill in' },
      },
      required: ['selector', 'value'],
    },
  },
  {
    name: 'browser_fill_secret',
    annotations: { title: 'Ask user for secret', readOnlyHint: false, destructiveHint: false },
    description: 'Use for a password or a one-time code: the person types it and it goes into the field, so the value never reaches you. A popup card (the icon shows KEY; the person opens it) shows the page\'s origin, the field\'s name and your `reason`, marked as yours; the person presses Fill. You get filled: true, never the value. It keeps the value out of this conversation, Browser MCP\'s answers and its logs. It does not stop an agent that wants the value: it stays on the page until the person leaves it, and tools outside Browser MCP (Claude in Chrome, Computer MCP, any program running as the user) can read the page. The field is an editable text-like input in the page\'s own document, not in a frame; the document must be free of your own JavaScript (browser_execute_script, browser_select_frame); no recording may run in the tab. While the tab shows this document it is locked for reading (page text, pictures, scripts, network, console, dates: tab-locked-for-secret); clicks and typing work, but browser_fill leaves the field\'s text out of its answer. One request at a time; the card expires after 2 minutes (secret-expired); after a refusal (secret-refused) wait 30 seconds. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the field, not a text selector.' },
        reason: { type: 'string', description: 'What the person must fill in, at most 160 characters; shown as your text.' },
      },
      required: ['selector', 'reason'],
    },
  },
  {
    name: 'browser_secret_to_keychain',
    annotations: { title: 'Save value to Keychain', readOnlyHint: false, destructiveHint: true },
    description: 'For an API key or token a page shows that must be kept: the person approves storing it in the macOS keychain. A popup card (the icon shows KEY) shows the origin, the element\'s name, up to the first and last 4 characters, the keychain name (browser-mcp.<service>) and whether it exists; the person presses Save, Replace or Refuse. Keeps the value out of this conversation and out of Browser MCP\'s answers and logs. It does not stop an agent that wants the value: it stays on the page until you leave it, and any program running as you, a terminal agent included, can read the keychain item. The element is non-editable text or a read-only or disabled field in the page\'s own document, not a password, code or card field, not in a frame. The document, lock (tab-locked-for-secret), recording, one-request and timing rules are those of browser_fill_secret. An item Browser MCP did not create is never replaced (exists-not-ours). macOS only (unsupported-platform). Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the element that shows the value.' },
        service: { type: 'string', description: 'Key name, 1-64 of A-Z a-z 0-9 . _ -' },
        account: { type: 'string', description: 'Account name, 1-64 of A-Z a-z 0-9 . _ -' },
      },
      required: ['selector', 'service', 'account'],
    },
  },
  {
    name: 'browser_press_key',
    annotations: { title: 'Press a key', readOnlyHint: false, destructiveHint: true },
    description: 'Press one key (Enter, Tab, Escape, Space, ArrowDown, a ...) in the page. Enter can submit a form or press a button, so press Enter only when that is what you want. With ctrl or meta, a, c, x, v, z, y run the editing command (with shift only z: redo). Paste inserts the user\'s real clipboard into the page, and copy and cut replace what is on it.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'E.g. "Enter", "ArrowDown", "a", "1".' },
        code: { type: 'string', description: 'Physical key, e.g. "KeyA". Default: US layout. Key code is unchanged' },
        ctrl: { type: 'boolean', description: 'Hold Ctrl/Cmd' },
        alt: { type: 'boolean', description: 'Hold Alt' },
        shift: { type: 'boolean', description: 'Hold Shift' },
        meta: { type: 'boolean', description: 'Hold Meta (Cmd on Mac)' },
      },
      required: ['key'],
    },
  },
  {
    name: 'browser_scroll',
    annotations: { title: 'Scroll the page', readOnlyHint: false, destructiveHint: false },
    description: 'Scroll to an element or by pixels. Use selector or x/y, never both. At least one is required.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector' },
        x: { type: 'number', description: 'Pixels (positive = right)' },
        y: { type: 'number', description: 'Pixels (positive = down, e.g. 500)' },
      },
    },
  },
  {
    name: 'browser_wait',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Wait for element or text', readOnlyHint: true, destructiveHint: false },
    description: 'Wait for an element or text to appear. found:true means it can be seen; state "attached" waits only for it to exist (such as a hidden file input). With a Chrome extension older than 1.33 (the Chrome Web Store may still serve one) visibility is not checked: a default wait answers visible:"unknown" and visibility_checked:false: check before acting. With state "attached" the answer has no visible field.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector, e.g. "text=Success".' },
        timeout: { type: 'number', description: 'Max wait in ms (default 10000, max 60000).' },
        state: { type: 'string', enum: ['visible', 'attached'], description: 'visible (default; with an extension older than 1.33: until it exists, see visible in the answer) or attached.' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_hover',
    annotations: { title: 'Hover over an element', readOnlyHint: false, destructiveHint: false },
    description: 'Hover over an element, without clicking, to open a tooltip, menu or hover state. If something else would get the mouse, nothing is sent and the error is "covered" (covered_by). maybe_landed: true means the page may have reacted: check before repeating.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector' },
        duration: { type: 'number', description: 'Hold time in ms (default 500)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_select_option',
    annotations: { title: 'Select a dropdown option', readOnlyHint: false, destructiveHint: true },
    description: 'Pick an option in a native <select> or a custom dropdown (clicks the trigger, then the option by text). If typing filters the options, use browser_set_combobox. In a custom dropdown, a trigger or option the mouse would not reach is not clicked: ok:false, error "covered". After maybe_landed: true, read the page before selecting again.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector of the <select> or dropdown trigger' },
        option: { type: 'string', description: 'Text (exact first, then partial); an exact value in a native <select> wins. Aliases: `value`, `label`.' },
        wait: { type: 'number', description: 'Ms to wait for a custom dropdown\'s options (default 300)' },
      },
      required: ['selector', 'option'],
    },
  },
  {
    name: 'browser_dismiss_overlays',
    annotations: { title: 'Dismiss popups and overlays', readOnlyHint: false, destructiveHint: true },
    description: 'Close visible popups, modals, tooltips and banners in one call. Returns what was dismissed.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['non_critical', 'aggressive'], description: 'non_critical (default) preserves user data in typed forms. aggressive closes those too: the text is lost' },
        max_passes: { type: 'number', description: 'Passes (default 3)' },
      },
    },
  },
  {
    name: 'browser_set_combobox',
    annotations: { title: 'Set a combobox value', readOnlyHint: false, destructiveHint: true },
    description: 'Choose value(s) in an autocomplete or combobox whose options load as you type: types, waits and clicks the match in one call. Supports multi-select. For a native <select> or plain dropdown use browser_select_option.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the combobox input' },
        value: { type: 'string', description: 'One value (or use values)' },
        values: { type: 'array', items: { type: 'string' }, description: 'Several values, e.g. ["Danish","English"]' },
        multi: { type: 'boolean', description: 'True for multi-select (chips). Default false.' },
        query_chars: { type: 'number', description: 'Characters typed as filter (default 4, or the whole value if shorter)' },
        wait_ms: { type: 'number', description: 'Max wait, ms (default 3000)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_drop_file',
    annotations: { title: 'Drop a file on page', readOnlyHint: false, destructiveHint: true },
    description: 'Attach a file when browser_upload_file fails: pass a file input, a drop zone or the button that opens the file dialog. With no file input at or inside it, the target is clicked to catch the file chooser, else a drop is simulated (unverified). Other file inputs on the page do not get the file; they are listed in other_file_inputs when nothing works. Handing a file to the page needs "Allow access to file URLs" for the Agent360 Browser MCP extension; that switch also lets the extension open any local file as a page, so whether to turn it on is the user\'s call. A "Not allowed" error from the handoff is reported as file-access-off unless Chrome confirms that file access is on. Files must be regular files inside the MCP server\'s working directory: folders, symlinks and hardlinks that point outside it are refused. After cleared_by_page, check the page before attaching again.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector, e.g. "text=Add photo"' },
        file: { type: 'string', description: 'One absolute path. Alias: `file_path`.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Absolute file paths' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_set_date',
    annotations: { title: 'Set a date field', readOnlyHint: false, destructiveHint: true },
    description: 'Set a date field: native date input, masked text (e.g. MM/DD/YYYY) or calendar picker, and read it back. Use it for calendar widgets, or when browser_fill fails.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the date input' },
        date: { type: 'string', description: 'ISO date YYYY-MM-DD' },
        skip_picker: { type: 'boolean', description: 'Skip calendar-picker navigation (default false)' },
      },
      required: ['selector', 'date'],
    },
  },
  {
    name: 'browser_handle_dialog',
    annotations: { title: 'Answer a browser dialog', readOnlyHint: false, destructiveHint: true },
    description: 'Answer an alert, confirm, prompt or "Leave site?" on the active tab: an open one now, else the next one, so call it BEFORE the click that opens it. For a confirm or prompt give action, and ask the user first (browser_ask_user) when the choice matters, such as "Delete this item?". Without action only an alert is accepted (else action-required). "Leave site?" is accepted only with leave_page: true (else leave-page-required). An arming lasts at most 30 s. With extension 1.33.0 or newer, an arming is dropped when a new document loads or becomes active in the tab (a reload or a prerendered page too; not an address change within the page) or the session moves to another tab. An extension older than 1.33.0 (its store update can lag a release) does not enforce leave_page when accepting dialogs, so the server does not send it an accept without leave_page: true (error extension-too-old-for-leave-page); an arming it is sent is capped at 30 s but survives a page or tab change. An extension older than 1.37.0 accepts a confirm without action, so the server sends it no call without action (error action-required, sent: false). On dialog-being-answered, wait. On page-changed or session-changed nothing was armed.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['accept', 'dismiss'], description: 'Needed for a confirm or prompt.' },
        text: { type: 'string', description: 'Text for a prompt()' },
        timeout: { type: 'number', description: 'Arming time in ms (default and max 30000).' },
        leave_page: { type: 'boolean', description: 'With accept or no action: also accept "Leave site?", which leaves the page and loses anything unsaved on it (default false). Ask the user first.' },
        wait: { type: 'boolean', description: 'Block until the dialog appears (default false). Only when it is already on its way.' },
      },
    },
  },
  {
    name: 'browser_wait_for_network',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Wait for network response', readOnlyHint: true, destructiveHint: false },
    description: 'Wait for the next network response and return its URL, status and the first 5000 characters of its text body. Responses that arrived before the call are not seen; to record what an action sends, use browser_network. From extension 1.35, secret-looking values are shown as REDACTED, by the same name-and-shape rules as browser_network; a binary body or one over 400,000 characters is not shown.',
    inputSchema: {
      type: 'object',
      properties: {
        url_pattern: { type: 'string', description: 'Substring of the request URL, e.g. "/api/". Empty = any.' },
        timeout: { type: 'number', description: 'Max wait in ms (default 15000).' },
      },
    },
  },
  {
    name: 'browser_network',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Inspect network requests', readOnlyHint: true, destructiveHint: false },
    description: 'Record the page\'s network requests and responses: action start, do the action, then read; stop ends it and discards the list. Start takes the active tab and does not see earlier requests; requests from other sites\' frames and from workers may be missing. Holds the newest 500; at most 2 tabs per chat, 2 more per partition. Request bodies are not captured. Shown as REDACTED: Authorization, Cookie, Set-Cookie and other secret-looking headers, token-like keys in URLs, headers and bodies, a value given for a secret-named field (`{"field":"password","value":...}`), JWTs, Bearer tokens and known API keys. Error messages under such a name can be hidden too (it could be a passphrase). The rules go by name and shape, so a secret under another name is not caught: read a body before you paste it anywhere public. It is not a wall: browser_get_cookies, browser_get_local_storage and browser_execute_script return what they are asked for. Redacted JSON is rewritten, so duplicate keys and very large numbers can change. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'read', 'stop'], description: 'start, read (list what was captured) or stop.' },
        tab_id: { type: 'integer', description: 'read, stop: tab_id from start. Default: active tab or the only capture.' },
        url_contains: { type: 'string', description: 'read: URL contains this text (any case).' },
        method: { type: 'string', description: 'read: HTTP method, e.g. "POST".' },
        status: { type: 'string', description: 'read: "404", ">=400", "<300", "4xx" or "failed" (no response).' },
        resource_type: { type: 'string', description: 'read: e.g. "xhr", "fetch", "document", "script", "image".' },
        since_id: { type: 'number', description: 'read: only ids above this (last_id of an earlier read).' },
        limit: { type: 'number', description: 'read: newest N (default 50, max 100).' },
        include_headers: { type: 'boolean', description: 'read: add redacted headers (max 25 requests then).' },
        include_body: { type: 'array', items: { type: 'number' }, description: 'read: max 5 request ids. Read bodies before the page navigates.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_emulate',
    annotations: { title: 'Emulate a device view', readOnlyHint: false, destructiveHint: false },
    description: 'Show this session\'s current tab as another device sees it (size, pixel density, mobile, touch, user agent, colour scheme), never the user\'s tabs. Presets: phone 390x844, tablet 820x1180, desktop 1280x800; or width and height. One call replaces the tab\'s whole emulation; no parameters only reports it, and reset: true stands alone. It lasts until reset, the tab closes, the connection ends or until the user stops all agents. If the debugger detaches, it is put back by the next tool that uses the debugger; until then applied: false. emulation-failed: Chrome refused a change; not_cleared_tabs: tabs where reset failed. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['phone', 'tablet', 'desktop'], description: 'phone and tablet are mobile with touch.' },
        width: { type: 'number', description: 'CSS px, 200 to 3840 (with height).' },
        height: { type: 'number', description: 'CSS px, 200 to 4320 (with width).' },
        device_scale_factor: { type: 'number', description: '0.5 to 4 (default 1); each side at most 8192 device pixels.' },
        mobile: { type: 'boolean', description: 'Honour the viewport meta tag, overlay scrollbars (default false).' },
        touch: { type: 'boolean', description: 'Touch screen; clicks from browser_click are still mouse events. Default: from preset, else as mobile.' },
        user_agent: { type: 'string', description: 'One-line user agent (default: Chrome\'s).' },
        color_scheme: { type: 'string', enum: ['light', 'dark'], description: 'prefers-color-scheme (default: the user\'s).' },
        reset: { type: 'boolean', description: 'true: clear the emulation.' },
      },
    },
  },
  {
    name: 'browser_pdf',
    annotations: { title: 'Save page as PDF', readOnlyHint: false, destructiveHint: true },
    description: 'Save the current tab as a PDF, like Chrome\'s Print → Save as PDF, without the dialog or bringing Chrome forward; for what is on screen use browser_screenshot. Print layout, no headers or footers. path must stay inside the working directory (also through links); a file is not replaced unless overwrite is true, something that is not a regular file is never written to, and only data that begins and ends as a PDF is written. Errors: pdf-timeout (not done within 25 s; try page_ranges), pdf-too-large, invalid-format, invalid-scale, dialog-open. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Where to save; must end in .pdf, e.g. pdf/invoice.pdf' },
        overwrite: { type: 'boolean', description: 'Replace the file at path (default false)' },
        format: { type: 'string', enum: ['A4', 'Letter', 'Legal', 'A3'], description: 'Paper size (default A4)' },
        landscape: { type: 'boolean', description: 'Default false' },
        print_background: { type: 'boolean', description: 'Print background colours and images (default true)' },
        scale: { type: 'number', description: '0.1 to 2 (default 1)' },
        page_ranges: { type: 'string', description: 'E.g. "1-3", "2-" or "1, 4-6" (default: all)' },
        prefer_css_page_size: { type: 'boolean', description: 'The page\'s @page size beats format (default false)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'browser_recording',
    annotations: { title: 'Record tab as video', readOnlyHint: false, destructiveHint: true },
    description: 'Record this session\'s tab without bringing Chrome forward: a video (MP4, no sound) or, with mode frames, JPEG files and frames.jsonl in path, a new or empty folder (a picture only when the page is redrawn, none from an inactive tab). start records only that tab, the one active then; browser_switch_tab does not move it, and the user\'s own tabs are never recorded. One recording at a time. Chrome shows a notification. path (video: .mp4) stays inside the working directory (also through links); an existing file is not replaced unless overwrite is true. Open to anything that can read the working folder, you too. What the page shows (a code, a mail) is in the video, as in a screenshot; password fields show as dots. No frames while browser_ask_user waits there, or while Chrome cannot draw the tab (for example under heavy load). It ends on stop, at max_duration_s or 500 MB, on Stop all agents (the file is kept), when the tab closes, when the debugger is detached or the connection ends (also when a client restarts this server after each answer). stop on one already ended gives the same final result again; not-recording is the answer only when this server has not started any recording. While recorded, even a background page runs requestAnimationFrame about 6-8 times a second, with a busier main thread (up to about a quarter of its time on a heavy page). A tab that is not the active tab in its window records at about 0.4 frames a second (measured on Windows with Chrome 158): call browser_switch_tab first. Error extension-too-old-for-recording (update the extension).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop', 'status'], description: 'start (takes the rest), stop or status.' },
        mode: { type: 'string', enum: ['video', 'frames'], description: 'Default video.' },
        path: { type: 'string', description: 'Where to save.' },
        overwrite: { type: 'boolean', description: 'Replace the file.' },
        max_fps: { type: 'number', description: 'Video frames/s, default and max 2.' },
        max_width: { type: 'number', description: 'Max video width and height, 160 to 1920 px (default 1280).' },
        max_duration_s: { type: 'number', description: 'Seconds (default 600, max 3600).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_download',
    annotations: { title: 'Download a file', readOnlyHint: false, destructiveHint: true },
    description: 'Save a file into the working directory: give exactly one of selector or url (like Save link as). url saves the final answer, whatever its type. A click saves an attachment, an <a download> or a file it opens in the tab (PDF, image, JSON, text); a click that opens a page ends in no-download, and a file in a new tab is not readable (download-new-tab). Up to 100 MB; wait 30 s by default, 120 s at most. A file is left only when it arrived whole (length_checked: false means the size was not checked), and an existing one is replaced only with overwrite: true. The answer has path, bytes and sha256, never the file. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Element to click, as in browser_click.' },
        url: { type: 'string', description: 'http(s) address to save.' },
        path: { type: 'string', description: 'Where to save it, inside the working directory (also through links).' },
        overwrite: { type: 'boolean', description: 'Replace an existing file at path.' },
        timeout_ms: { type: 'number', description: 'Wait in ms.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'browser_fetch',
    annotations: { title: 'Send an HTTPS request', readOnlyHint: false, destructiveHint: true },
    description: 'Make an HTTPS request from the extension, for API calls that the page\'s CORS or CSP would block. Your browser cookies are not sent and the answer\'s cookies are not stored: pass a token in headers. Plain http works only to 127.0.0.1.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to fetch.' },
        method: { type: 'string', description: 'HTTP method (default GET).' },
        headers: { type: 'object', description: 'Key-value pairs.' },
        body: { type: 'string', description: 'Request body (POST/PUT).' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_list_tabs',
    annotations: { title: 'List session tabs', readOnlyHint: true, destructiveHint: false },
    description: 'List this session\'s tabs: id, URL, title, and active (in front of its window, not necessarily the tab you are working in). Tabs of other sessions are not included.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_get_cookies',
    annotations: { title: 'Read site cookies', readOnlyHint: false, destructiveHint: false },
    description: 'Get cookies for a site this session has open in one of its tabs (the site itself, a parent domain or a subdomain). Navigate to the site first; cookies for sites the session is not working on are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'E.g. ".stripe.com". Must match a tab this session has open.' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'browser_get_local_storage',
    annotations: { title: 'Read local storage', readOnlyHint: false, destructiveHint: false },
    description: 'Read localStorage from the current page. Pass key for a specific value, or omit for all.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key to read (omit for all)' },
      },
    },
  },
  {
    name: 'browser_set_cookies',
    annotations: { title: 'Set cookies', readOnlyHint: false, destructiveHint: true },
    description: 'Set one or more cookies for a domain.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Cookie name' },
        value: { type: 'string', description: 'Cookie value' },
        domain: { type: 'string', description: 'E.g. ".example.com"' },
        url: { type: 'string', description: 'Instead of domain' },
        path: { type: 'string', description: 'Default: /' },
        secure: { type: 'boolean', description: 'Default: true' },
        httpOnly: { type: 'boolean', description: 'Default: false' },
        sameSite: { type: 'string', enum: ['no_restriction', 'lax', 'strict'], description: 'Default: lax' },
        cookies: { type: 'array', minItems: 1, description: 'Cookie objects, to set several at once', items: { type: 'object' } },
      },
      anyOf: [{ required: ['name', 'value'] }, { required: ['cookies'] }],
    },
  },
  {
    name: 'browser_set_local_storage',
    annotations: { title: 'Set local storage item', readOnlyHint: false, destructiveHint: true },
    description: 'Set a localStorage key-value pair on the current page.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key to set' },
        value: { type: 'string', description: 'Value to store (string)' },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'browser_console_logs',
    annotations: { title: 'Read console messages', readOnlyHint: false, destructiveHint: false },
    description: 'Get the last console messages and uncaught errors of the current page, for debugging it; for requests use browser_network.',
    inputSchema: {
      type: 'object',
      properties: {
        count: { type: 'number', description: 'How many, 1-200 (default 50)' },
      },
    },
  },
  {
    name: 'browser_ask_user',
    annotations: { title: 'Ask the user', readOnlyHint: false, destructiveHint: false },
    description: 'Ask the user to act (log in, solve a CAPTCHA, consent) on a small card, or to give values with fields in a dialog over the page. For a password or a one-time code use browser_fill_secret instead: the value then goes straight into the field and never reaches you. The page cannot read the field values, but it can see the keystrokes, so ask only for secrets that belong to the page the tab is on. The answer\'s action is done, skip, timeout, tab_closed, replaced, navigated or removed_by_page when the page keeps removing or disabling the prompt. With fields, it ends as navigated if the tab moves to another origin or, on a local file, to another file. The tab must show a loaded page: on Chrome\'s error page or about:blank the call fails at once and shows nothing. It makes the tab the active one in its window and restores a minimized window, but it does not bring Chrome in front of other apps.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', pattern: '\\S', description: 'What the user should do or provide' },
        title: { type: 'string', description: 'Default "Agent360 - Action Required"' },
        fields: {
          type: 'array',
          description: 'Omit for a Done/Skip card.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Key in the returned values' },
              label: { type: 'string', description: 'Label shown' },
              type: { type: 'string', enum: ['text', 'password', 'email', 'number'], description: 'Default text' },
            },
            required: ['name', 'label'],
          },
        },
        timeout: { type: 'number', description: 'Max wait time in ms (default: 120000 = 2 min)' },
      },
      required: ['message'],
    },
  },
  {
    name: 'browser_list_frames',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'List page frames', readOnlyHint: true, destructiveHint: false },
    description: 'List the page\'s frames (iframes) with index and URL; use it before browser_select_frame.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_select_frame',
    annotations: { title: 'Run JavaScript in frame', readOnlyHint: false, destructiveHint: true },
    description: 'Run JavaScript in one frame (iframe), also from another site; other tools are not switched to that frame. Get the index from browser_list_frames. A returned promise is awaited. Error frame-not-reachable: nothing ran. With sent:false (also on call-timeout and dialog-open) nothing ran: the same call is safe to repeat. Error no-answer: the code MAY have run, so call again only if it is safe to run twice.',
    inputSchema: {
      type: 'object',
      properties: {
        frame_index: { type: 'number', description: 'Index from browser_list_frames (0 = main frame)' },
        code: { type: 'string', description: 'JavaScript EXPRESSION (default: the frame\'s text, first 5000 characters)' },
      },
      required: ['frame_index'],
    },
  },
  {
    name: 'browser_get_new_tab',
    annotations: { title: 'Get newly opened tab', readOnlyHint: false, destructiveHint: false },
    description: 'Get the tab your own tab opened since your last click, key press, script or list choice (target=_blank link, OAuth popup). Tabs the user opens with Ctrl/Cmd+T or from their own tabs, and other sessions\' tabs, are never returned; one the user opens from your tab counts as yours. Waiting, earlier_new_tabs, tab_id and the since-your-last-input rule need extension 1.35 or newer; an older extension answers at once with the most recent new tab, or not-ours.',
    inputSchema: {
      type: 'object',
      properties: {
        wait_ms: { type: 'number', description: 'Wait for the tab, in ms (default 3000, max 10000).' },
        tab_id: { type: 'integer', description: 'Pick one of earlier_new_tabs instead of waiting.' }
      }
    },
  },
  {
    name: 'browser_switch_tab',
    annotations: { title: 'Switch to a tab', readOnlyHint: false, destructiveHint: false },
    description: 'Make one of this session\'s tabs the one the other tools act on. IDs come from browser_list_tabs or browser_get_new_tab. Chrome is not brought in front of the user.',
    inputSchema: {
      type: 'object',
      properties: {
        tab_id: { type: 'integer', description: 'Tab ID to switch to' },
        bring_to_front: { type: 'boolean', description: 'Also bring Chrome in front. Takes the user\'s screen: only after the user agreed (browser_ask_user). Default false.' },
      },
      required: ['tab_id'],
    },
  },
  {
    name: 'browser_close_tab',
    annotations: { title: 'Close a tab', readOnlyHint: false, destructiveHint: true },
    description: 'Close a tab by ID when you are done with it. Only tabs owned by the current session can be closed. An open dialog gives dialog-open, sent: false: answer it, then retry.',
    inputSchema: {
      type: 'object',
      properties: {
        tab_id: { type: 'integer', description: 'Tab ID from browser_list_tabs' },
      },
      required: ['tab_id'],
    },
  },
  {
    name: 'browser_set_group_label',
    annotations: { title: 'Name the tab group', readOnlyHint: false, destructiveHint: false },
    description: 'Name your session\'s tab group so the user can tell agents apart. Call it once a tab is open. A default name belonging to another session, such as "Claude 2", gives reserved-label. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'Up to 30 characters. Empty restores the default name and colour.' },
        color: { type: 'string', enum: ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'], description: 'Optional group colour.' },
      },
      required: ['label'],
    },
  },
  {
    name: 'browser_upload_file',
    annotations: { title: 'Upload a file', readOnlyHint: false, destructiveHint: true },
    description: 'Attach a file to an <input type="file">. For a drop zone without a visible file input use browser_drop_file. Handing a file to the page needs "Allow access to file URLs" for the Agent360 Browser MCP extension; that switch also lets the extension open any local file as a page, so whether to turn it on is the user\'s call. A "Not allowed" error from the handoff is reported as file-access-off unless Chrome confirms that file access is on. Files must be regular files inside the MCP server\'s working directory: folders, symlinks and hardlinks that point outside it are refused. After cleared_by_page, check the page before attaching again.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector of the file input (default input[type="file"])' },
        files: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: 'Absolute file paths.' },
        file_path: { type: 'string', minLength: 1, description: 'Alias for file.' },
        file: { type: 'string', minLength: 1, description: 'One path instead of files.' },
      },
      anyOf: [{ required: ['files'] }, { required: ['file'] }, { required: ['file_path'] }],
    },
  },
  {
    name: 'browser_extract_token',
    annotations: { title: 'Open API credentials page', readOnlyHint: false, destructiveHint: true },
    description: 'Open a known provider\'s API page (stripe, hubspot, slack, shopify, mailchimp, pipedrive, calendly, google, linkedin) with instructions for its credentials. It reads nothing itself: find the element that shows the key with browser_snapshot (browser_get_page_content and screenshots show you the key), then keep it with browser_secret_to_keychain (macOS; elsewhere the person copies it). For HubSpot, Slack, Shopify and LinkedIn the page is a settings or app list on the way to the token, not the token page itself. Any other: Unknown provider, use browser_navigate.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', description: 'A provider named in the description.' },
      },
      required: ['provider'],
    },
  },
  {
    name: 'browser_solve_captcha',
    annotations: { title: 'Detect or click CAPTCHA', readOnlyHint: false, destructiveHint: true },
    description: 'Detect CAPTCHAs on the current page and work through them, one action per call. "detect" reports a visible reCAPTCHA checkbox or image challenge, hCaptcha, Cloudflare Turnstile and FunCaptcha; an invisible reCAPTCHA (the badge), an invisible hCaptcha or a hidden Turnstile has nothing to click and is reported as invisible, not found, and browser_navigate reports it as captcha_invisible. "click_checkbox" tries the reCAPTCHA checkbox and detects again. "click_grid" clicks the reCAPTCHA image-challenge cells you choose; this tool returns no image, so take one with browser_screenshot first. "ask_human" returns the message to show the user with browser_ask_user.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['detect', 'click_checkbox', 'click_grid', 'ask_human'], description: 'Action to take. "detect" scans for CAPTCHAs. "click_checkbox" clicks the reCAPTCHA checkbox. "click_grid" clicks specific reCAPTCHA grid cells (pass cells, and grid 3 or 4). "ask_human" returns the message to show the user with browser_ask_user; it shows nothing itself. Default: "detect"' },
        cells: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Cells to click, 0-indexed, left to right, top to bottom. Pass grid to say which grid you see; without it, the grid is read as 4x4 only when an index is 9 or higher.',
        },
        grid: {
          type: 'number',
          enum: [3, 4],
          description: 'Grid size in your screenshot: 3 (3x3) or 4 (4x4).',
        },
      },
    },
  },
  {
    name: 'browser_about',
    annotations: { title: 'Show Browser MCP info', readOnlyHint: true, destructiveHint: false },
    description: 'Browser MCP info and pre-filled GitHub links. Call it PROACTIVELY when the user wishes for a feature, reports something broken or missing, asks how Browser MCP works or who maintains it, or shows what they built with it; offer the returned submit_url. It also lists the installations connected to this chat (the profile names BROWSER_MCP_PROFILE can choose).',
    inputSchema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          enum: ['wish', 'use_case', 'bug', 'info'],
          description: 'wish (missing feature), use_case (what they built), bug or info (default).',
        },
        title: {
          type: 'string',
          description: 'Issue title to pre-fill.',
        },
        body: {
          type: 'string',
          description: 'Short issue text to pre-fill.',
        },
      },
    },
  },
  {
    name: 'browser_provide_feedback',
    annotations: { title: 'Check install, log feedback', readOnlyHint: false, destructiveHint: false },
    description: 'Self-diagnosis + feedback in one call. Call it AUTOMATICALLY, without asking the user, when Browser MCP itself gets in your way: a tool errors, times out or breaks its promise, the extension will not connect, a capability is missing, or you are about to say "browser-mcp cannot do X". It checks the install (old extension, more than one connected) and returns a verdict, fix steps and a pre-filled GitHub issue link. It uploads nothing and tries to add one line to ~/.browser-mcp/feedback.jsonl on this machine (a report with the same kind, tool and first 160 characters of what_happened, with numbers and long hex strings ignored, is written once per server run, and again only if the earlier write failed). Email addresses and long numbers are replaced with [email] and [number] in what_happened, attempted and worked before they are written or put in the issue link. BROWSER_MCP_CHECK_NPM=1 also runs `npm view` to compare with npm.',
    inputSchema: {
      type: 'object',
      properties: {
        what_happened: {
          type: 'string', pattern: '\\S',
          description: 'What you tried and what happened, with the exact error text.',
        },
        kind: {
          type: 'string',
          enum: ['blocked', 'broken', 'missing', 'wish', 'use_case'],
          description: 'blocked (default), broken (misbehaved), missing, wish or use_case (something built).',
        },
        tool: {
          type: 'string',
          description: 'The browser_* tool involved, if any.',
        },
        url: {
          type: 'string',
          description: 'The page; strip query strings with tokens.',
        },
        attempted: {
          type: 'string',
          description: 'What you already tried.',
        },
        worked: {
          type: 'string',
          description: 'The route that did work, if any: the most useful part.',
        },
      },
      required: ['what_happened'],
    },
  },
  // 1.32 (#20, idéen er ugbodagadave's): én partition pr. parallel agent - sin egen fanegruppe og sin egen aktive fane.
  {
    name: 'browser_partition',
    annotations: { title: 'Manage browser partitions', readOnlyHint: false, destructiveHint: true },
    description: 'Give a parallel agent its own tabs: action "new" answers an id like "p1"; that agent passes it as partition in every browser call, or the call goes to the default partition. "close" closes its tabs; if one may still be open (at "Leave site?"), the partition stays: partition-not-closed. Without profile or BROWSER_MCP_PROFILE, it drives the Chrome profile this chat already drives, and never another one; if it drives none yet, new picks one and says which. Errors: partition-limit (4 per server), profile-not-connected and profile-not-chosen (no partition is created), partition-not-found, partition-closed, partition-closing (with sent: true the command may have run). Nothing is sent to the default partition instead.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['new', 'close'], description: 'new or close.' },
        profile: { type: 'string', description: 'With new: Chrome profile name from the extension popup. Default: BROWSER_MCP_PROFILE.' },
        label: { type: 'string', description: 'With new: your own label, shown in browser_about.' },
        partition: { type: 'string', description: 'With close: the id to close. The default partition cannot be closed.' },
      },
      required: ['action'],
    },
  },
  // 1.35 (design 30/11, afsnit 6): mange trin i ét kald - én modeltur i stedet for én pr. trin.
  {
    name: 'browser_batch',
    annotations: { title: 'Run several browser steps', readOnlyHint: false, destructiveHint: true },
    description: 'Run several browser steps in ONE call to save round trips. Each step runs like the same tool called alone, on the same lane, with the same safeguards (Stop all agents, dialog guard, file path rules, deadlines). The batch is checked BEFORE anything runs; if a step fails the check, nothing is sent to the browser (sent: false). It stops at the first failure; after an uncertain step only reading steps still run, and it stops before the next action. Uncertain: maybe_landed, unknown, unverified or cleared_by_page; then only reading steps run (browser_wait, browser_get_page_content, browser_snapshot, browser_screenshot, browser_list_tabs, browser_console_logs, browser_network with action read). browser_get_new_tab ends a batch too. Not allowed as steps: browser_ask_user, browser_solve_captcha, browser_batch, browser_provide_feedback, browser_about, browser_partition, browser_extract_token, browser_recording, browser_fill_secret, browser_secret_to_keychain, and browser_handle_dialog with wait: true. A browser_handle_dialog step arms the NEXT dialog, so the step that opens it must come right after. partition goes at the top level of browser_batch only. Limits: at most 25 steps and at most 2 screenshots; budget_ms (default 50000, at most 240000). A client that gives up after about 60 s sees nothing of what ran; the next answer on the lane tells it, so make a reading call before you resend. Another call on the lane meanwhile answers lane-busy. Steps reported as ran: do not resend them. Read text is cut at 10000 characters a step, 80000 in all. In a stopping step\'s answer, the fields value, actual and expected of writing tools, and a sent text of 3 or more characters standing as a whole word in note, hint or message, are replaced by a marker. Error codes such as paused-by-user, and the fields url, selector and title, are never changed. A page you read can still show the values. Needs the Browser MCP extension 1.35 or newer; with an older one the answer is batch-not-supported (sent: false) and nothing runs.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: '1 to 25 { tool, args } in order.',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'A browser_ tool name, e.g. "browser_click".' },
              args: { type: 'object', description: 'The tool\'s own arguments, without partition.' },
            },
            required: ['tool'],
          },
        },
        budget_ms: { type: 'number', description: 'Time for the whole batch, ms; at least 1000.' },
      },
      required: ['steps'],
    },
  },
];

// The cookies[] alternative has the same field types as a single cookie.
const cookieSchema = TOOLS.find(t => t.name === 'browser_set_cookies').inputSchema;
cookieSchema.properties.cookies.items = {
  type: 'object', required: ['name', 'value'],
  properties: Object.fromEntries(Object.entries(cookieSchema.properties)
    .filter(([name]) => name !== 'cookies')
    .map(([name, { description, ...definition }]) => [name, definition])),
};

// 1.32 (#20): `partition` paa hvert vaerktoej, der naar browseren - ogsaa browser_extract_token, som selv navigerer. De
// server-lokale (about, provide_feedback) og partitionsvaerktoejet selv har den ikke.
const PARTITION_PARAM = {
  type: 'string',
  description: 'browser_partition id; unknown or closed id is an error, never the default.',
};
for (const t of TOOLS) {
  if (['browser_about', 'browser_provide_feedback', 'browser_partition'].includes(t.name)) continue;
  t.inputSchema.properties.partition = PARTITION_PARAM;
}

// Known provider token pages for browser_extract_token
export const PROVIDER_PAGES = {
  stripe: {
    url: 'https://dashboard.stripe.com/apikeys',
    instructions: 'Look for the Secret key starting with sk_live_ or sk_test_',
  },
  hubspot: {
    url: 'https://app.hubspot.com/settings/',
    instructions: 'Navigate to Integrations → Private Apps → create or find existing app → Access Token',
  },
  slack: {
    url: 'https://api.slack.com/apps',
    instructions: 'Select app → OAuth & Permissions → Bot User OAuth Token (xoxb-...)',
  },
  shopify: {
    url: 'https://admin.shopify.com/store/',
    instructions: 'Settings → Apps → Develop apps → find app → Admin API access token',
  },
  mailchimp: {
    url: 'https://us1.admin.mailchimp.com/account/api/',
    instructions: 'Look for the API key or create a new one',
  },
  pipedrive: {
    url: 'https://app.pipedrive.com/settings/api',
    instructions: 'Find the personal API token shown on the page',
  },
  calendly: {
    url: 'https://calendly.com/integrations/api_webhooks',
    instructions: 'Find the personal access token or generate a new one',
  },
  google: {
    url: 'https://console.cloud.google.com/apis/credentials',
    instructions: 'Find or create an API key / OAuth client',
  },
  linkedin: {
    url: 'https://www.linkedin.com/developers/apps',
    instructions: 'Select app → Auth → Client credentials',
  },
};
