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
    description: 'Navigate the active browser tab to a URL. Reuses the current tab by default. Pass new_tab=true only when you need to keep the current page open; the new tab opens in the background, and the answer then says active: false. In the current tab the answer is ok:true only when Chrome took the address and the new page is proven loaded within about 25 s. If the page asks "Leave site?", the default answer is Stay (an armed browser_handle_dialog answers instead only if it is a dismiss, or an accept armed with leave_page: true) and the reply is error beforeunload-blocked with the tab\'s actual url: the page may hold unsaved work, so ask the user (browser_ask_user) before you call again with leave_page:true. Other errors carry sent (was the address sent to Chrome?) and a note: navigation-in-progress (wait), dialog-open (answer it with browser_handle_dialog), tab-not-responding, page-not-loaded (an error page; see chrome_error), navigation-failed, dialog-unconfirmed, navigation-unconfirmed (no load proven in time; may_complete_later and pending_url say it can still happen, so read the tab before sending again; a download or a 204 answer ends here too), tab-closed, session-changed (nothing was sent) and no-active-tab (no other tab is guessed and nothing was sent; use browser_switch_tab, or new_tab: true).',
    inputSchema: {
      type: 'object',
      properties: {
        eget_vindue: { type: 'boolean', description: 'Requires new_tab. Opens the page in its own Chrome window, without focus unless you pass fokuser:true. Whether Chrome delivers mouse and keyboard input to a window without focus is unmeasured in desktop Chrome, so read landed in each input tool\'s answer. You can put the window on another display and pass fokuser:true - but focus is exclusive: while this window has it, whatever the person types lands in it. Use that only on a machine nobody is typing on.' },
        fokuser: { type: 'boolean', description: 'With eget_vindue: ASK for the new window to get the operating system\'s focus; Chrome can refuse. Read `fokuseret` and `placeret_som_bedt` in the reply. Do not rely on vindue_x to keep a run off the user\'s screen.' },
        vindue_x: { type: 'number', description: 'With eget_vindue: the window\'s left edge in global screen points; a NEGATIVE value is a display to the left of the main one. No tool lists the displays: use a coordinate you know is on an unused screen, and read `placeret_som_bedt`.' },
        vindue_y: { type: 'number', description: 'With eget_vindue: the window\'s top edge in global screen points.' },
        vindue_bredde: { type: 'number', description: 'With eget_vindue: window width in points.' },
        vindue_hoejde: { type: 'number', description: 'With eget_vindue: window height in points.' },
        url: { type: 'string', description: 'URL to navigate to' },
        new_tab: { type: 'boolean', description: 'Open in new tab instead of reusing current (default: false). If the session\'s only tab is still an empty about:blank placeholder, that tab is used instead of opening another.' },
        leave_page: { type: 'boolean', description: 'Answer "Leave site?" with Leave instead of Stay (default: false), so unsaved changes on the current page are lost. Only after the user has agreed (browser_ask_user). An armed browser_handle_dialog on the tab takes precedence over this.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_get_page_content',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Read page content', readOnlyHint: true, destructiveHint: false },
    description: 'Get the content of the current page as text or HTML. Pass `selector` to read one part of a large page instead of all of it. The answer is capped at 30000 characters by default and says so when it had to cut, with the real length, so a truncated page is never mistaken for a whole one.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['text', 'html'], description: 'Output format (default: text)' },
        selector: { type: 'string', description: 'CSS selector. Reads only that element instead of the whole page. If it matches nothing the call fails rather than silently returning the whole page.' },
        max_chars: { type: 'number', description: 'Cap on returned characters (default: 30000). Over the cap the answer carries truncated: true and total_chars.' },
      },
    },
  },
  {
    name: 'browser_snapshot',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Map page elements', readOnlyHint: true, destructiveHint: false },
    description: 'Map the page: what you can act on, each with a role, a name and a selector that browser_click resolves to that element (checked in the page), plus disabled, checked, expanded, selected, href (no query or fragment), covered: true when something lies over it, and an ordinary field\'s value (up to 100 characters). Only what is shown, in the page\'s own document (frame 0); a hidden file field has hidden: true. A password, one-time-code or card field has sensitive: true and its value is not read; an element showing a key has role secret and sensitive: true, never its text. A locked tab answers tab-locked-for-secret. truncated: true and total when it cuts. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of one part of the page to map (default: the whole page).' },
      },
    },
  },
  {
    name: 'browser_extract_list',
    annotations: { title: 'Read a scrolling list', readOnlyHint: false, destructiveHint: false },
    description: "Read a long or virtualised list from the top, scrolling its container until no new rows appear. Use instead of browser_get_page_content when only visible rows exist in the DOM. Finds the scrollable ancestor automatically. An active tab gets real wheel events, including at the bottom, to load feeds such as Threads and X. Hidden pages get no wheel/scroll events, IntersectionObserver callbacks or animation frames: incomplete results have reached_end:false and a note. Returns deduplicated row text, scroll_method (wheel, script or \"wheel, then script\") and reached_end. True means a visible list stayed at the bottom without new rows, growth or movement for stable_rounds rounds. No matching nonempty rows: no-rows.",
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector matching ONE repeating row (e.g. \'[role="option"]\' in Outlook, \'tr\' in a table)' },
        container: { type: 'string', description: 'Optional CSS selector for the scrollable container (default: auto-detected).' },
        max_rows: { type: 'number', description: 'Stop after this many unique rows (default 500, max 5000)' },
        stable_rounds: { type: 'number', description: 'Rounds in a row with no new rows, growth or movement before stopping, and at the bottom before reached_end (default 3)' },
        scroll_step: { type: 'number', description: 'Pixels per scroll. Omit for 85% of the container height.' },
        wait_ms: { type: 'number', description: 'Wait after each scroll so new rows can render (default 350)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_screenshot',
    annotations: { title: 'Take a screenshot', readOnlyHint: false, destructiveHint: true },
    description: 'Take a screenshot of the visible area of the current tab. Returns base64 PNG, or saves to disk if path is provided. The image is in device pixels; when Chrome reports them in time, the answer also gives the CSS viewport size and devicePixelRatio, which browser_click_xy coordinates need. Chrome stays where it is: if its window is covered by other windows, there is no picture and the answer is error "window-covered".',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path inside the working directory to save the screenshot to (e.g. screenshots/page.png). It must end in .png (the screenshot is PNG data) and stay inside the working directory (also through links), and an existing file is not replaced unless overwrite is true; all of it is checked before the screenshot is taken.' },
        overwrite: { type: 'boolean', description: 'Replace an existing image file at path (default: false)' },
        bring_to_front: { type: 'boolean', description: 'Raise Chrome in front of the user if its window is covered, and leave it there. Takes the user\'s screen: only after the user agreed (browser_ask_user). Default false.' },
      },
    },
  },
  {
    name: 'browser_execute_script',
    annotations: { title: 'Run JavaScript in page', readOnlyHint: false, destructiveHint: true },
    description: 'Execute JavaScript in the current page, through the Chrome debugger (Runtime.evaluate) in the page\'s own context: the page\'s globals are visible and its Content Security Policy does not block it. A returned promise is awaited. If the code throws, the answer is ok:false with error and name, and the code is not run again. If a JavaScript dialog (alert, confirm, prompt or "Leave site?") is open on the tab, the answer is at once error dialog-open with dialog_type and message: answer it with browser_handle_dialog. With sent:false nothing ran, so call again; with sent:true your code opened it, so do not. The call answers within 29.5 s; if the time runs out before the code is sent, the answer is error call-timeout with sent:false (nothing ran). If no answer reaches the server within 45 s (Chrome itself stalled), the answer is error no-answer with sent:"unknown": the code MAY have run, it is not repeated, and you should call again only if it is safe to run twice. IMPORTANT: the parameter is `code` (NOT `script` - though that alias is accepted), and it must be an EXPRESSION, not statements: use an IIFE `(() => { ...; return x; })()`. Top-level `return` is a syntax error.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'JavaScript EXPRESSION to evaluate in page context. For multi-statement logic use an IIFE: (() => { ...; return result; })()' },
      },
      required: ['code'],
    },
  },
{
    name: 'browser_double_click',
    annotations: { title: 'Double-click an element', readOnlyHint: false, destructiveHint: true },
    description: 'True double-click on an element (two trusted press/release pairs with escalating clickCount). Use it where two single clicks would trigger an inline rename. If the mouse would not reach the target at its center - another element lies in front of it (an overlay, a dialog\'s backdrop), the target does not take clicks there (pointer-events, visibility, clipping), or a different control inside it would get the click (a delete button on a card; for a container that is not clickable itself, its own plain link with a real address (a hash route with a path, such as #/orders, counts; a fragment with no target on the page does not) does not count, nor does a web component\'s own button that covers it, nor a box with a checkbox, switch or radio role right next to a hidden field and the only one in the nearest label around it, a label of that field (a box inside a closed shadow root cannot be seen and is not counted), which counts as that field) - the answer is ok:false with error "covered" and covered_by. Found before the mouse is sent, nothing is sent; if it comes in front afterwards, the rest of the presses and clicks are stopped (a release the page moves elsewhere is let through), and the answer also has maybe_landed: true, because the page may already have reacted.',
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
    description: 'Right-click an element (trusted CDP mouse events) to open page-level context menus. Note: Chrome\'s NATIVE context menu does not open via CDP - only in-page menus. If the mouse would not reach the target at its center - another element lies in front of it (an overlay, a dialog\'s backdrop), or the target does not take clicks there (pointer-events, visibility, clipping) - the answer is ok:false with error "covered" and covered_by. Found before the mouse is sent, nothing is sent; if it comes in front afterwards, the rest of the presses and clicks are stopped (a release the page moves elsewhere is let through), and the answer also has maybe_landed: true, because the page may already have reacted.',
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
    description: 'ESCAPE HATCH: Click at raw viewport coordinates (CSS pixels) with fully trusted mouse events. Use when a visible button resists every selector strategy: take a screenshot, read the button\'s position, click its center. Coordinates are CSS pixels, NOT image pixels: convert with the viewport line browser_screenshot returns: x_css = x / W * css_width and y_css = y / W * css_width, where (x, y) is the point in the image and W is the width the image is shown to you at.',
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', description: 'X coordinate (CSS pixels, from left of viewport)' },
        y: { type: 'number', description: 'Y coordinate (CSS pixels, from top of viewport)' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'browser_reattach_debugger',
    annotations: { title: 'Reattach the debugger', readOnlyHint: false, destructiveHint: false },
    description: 'RECOVERY: Force-detach and re-attach the Chrome debugger on the current tab. Use when tools (click/fill/press_key) start timing out or reporting ghost-attach ("Debugger attach failed ... ghost") while list_tabs still works. Refused while a dialog can be answered.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_click',
    annotations: { title: 'Click an element', readOnlyHint: false, destructiveHint: true },
    description: 'Click an element on the page. Auto-scrolls the element into view and uses real mouse events. A text selector looks inside an open modal dialog first (a <dialog> opened with showModal, or a visible element with aria-modal="true"), exact text before partial. If the mouse would not reach the target at its center - another element lies in front of it (an overlay, a dialog\'s backdrop), the target does not take clicks there (pointer-events, visibility, clipping), or a different control inside it would get the click (a delete button on a card; for a container that is not clickable itself, its own plain link with a real address (a hash route with a path, such as #/orders, counts; a fragment with no target on the page does not) does not count, nor does a web component\'s own button that covers it, nor a box with a checkbox, switch or radio role right next to a hidden field and the only one in the nearest label around it, a label of that field (a box inside a closed shadow root cannot be seen and is not counted), which counts as that field) - the answer is ok:false with error "covered" and covered_by. Found before the mouse is sent, nothing is sent; if it comes in front afterwards, the rest of the presses and clicks are stopped (a release the page moves elsewhere is let through), and the answer also has maybe_landed: true, because the page may already have reacted. If the click opens a JavaScript dialog (alert, confirm, prompt or "Leave site?"), Chrome freezes the page until it is answered, so whether the target got the click cannot be read: the answer is maybe_landed: true. While the dialog is still waiting it also carries dialog_open with its type and message - answer it with browser_handle_dialog, then check the state. If it was already closed or answered again before the reply was written, there is no dialog_open and the note says it is gone: do not answer it again.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector or text selector. Text formats: "text=Click me" (any element), "button:text(Submit)" (specific tag)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_fill',
    annotations: { title: 'Fill a form field', readOnlyHint: false, destructiveHint: true },
    description: 'Fill a form input field with a value. Auto-scrolls and focuses the element. For date inputs use browser_set_date, for autocomplete/combobox use browser_set_combobox. With a text selector the field is clicked first, so the same check as browser_click applies: if the mouse would not reach it at its center, nothing is typed and the answer is ok:false with error "covered".',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector or text selector for the input field' },
        value: { type: 'string', description: 'Value to fill in' },
      },
      required: ['selector', 'value'],
    },
  },
  {
    name: 'browser_fill_secret',
    annotations: { title: 'Ask user for secret', readOnlyHint: false, destructiveHint: false },
    description: 'Have the person fill a password or a one-time code into a field, so the value never reaches you. A popup card (the icon shows KEY; the person opens it) shows the page\'s origin, the field\'s name and your `reason`, marked as yours; the person types the value there and presses Fill, and it is written into the field. You get filled: true, never the value. It keeps the value out of this conversation, Browser MCP\'s answers and its logs. It does not stop an agent that wants the value: it stays on the page until the person leaves it, and tools outside Browser MCP (Claude in Chrome, Computer MCP, any program running as the user) can read the page. Rules: a CSS selector for an editable text, password, email, phone, number, search or URL input in the page\'s own document (not a field in a frame, e.g. 3-D Secure); the document must be free of your own JavaScript (browser_execute_script, browser_select_frame); no recording may run in the tab. While the tab shows this document it is locked for reading (page text, pictures, scripts, network, console, dates: tab-locked-for-secret); clicks and typing work, but browser_fill leaves the field\'s text out of its answer. One request at a time; the card expires after 2 minutes; after a refusal wait 30 seconds. Errors are fixed codes (secret-refused, secret-expired, document-not-clean ...). Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the field in the page\'s own document (no text selector, no field inside a frame)' },
        reason: { type: 'string', description: 'What you need the person to fill in, in a short sentence (at most 160 characters); the card marks it as your text.' },
      },
      required: ['selector', 'reason'],
    },
  },
  {
    name: 'browser_secret_to_keychain',
    annotations: { title: 'Save value to Keychain', readOnlyHint: false, destructiveHint: true },
    description: 'Have the person approve that a value a page shows (an API key, a token) is stored in the macOS keychain. The extension reads the element; a popup card (the icon shows KEY) shows the origin, the element\'s name, up to the first and last 4 characters, the keychain name (browser-mcp.<service>) and whether it exists; the person presses Save (Replace if it exists) or Refuse. You get saved: true, the names, and the last 4 characters only for a value of 20 or more. Keeps the value out of this conversation and out of Browser MCP\'s answers and logs. It does not stop an agent that wants the value: it stays on the page until you leave it, and any program running as you, a terminal agent included, can read the keychain item. Rules: selector is non-editable text or a read-only or disabled field in the page\'s own document, not a password, code or card field, not in a frame; service and account are 1-64 letters, digits, dots, hyphens or underscores; the document, lock (tab-locked-for-secret), recording, one-request and timing rules are those of browser_fill_secret; an item Browser MCP did not create is never replaced (exists-not-ours); macOS only (unsupported-platform). Errors are fixed codes, never a value. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector of the element that shows the value (page\'s own document, not a frame)' },
        service: { type: 'string', description: 'Key name, 1-64 of A-Z a-z 0-9 . _ -' },
        account: { type: 'string', description: 'Account name, 1-64 of A-Z a-z 0-9 . _ -' },
      },
      required: ['selector', 'service', 'account'],
    },
  },
  {
    name: 'browser_press_key',
    annotations: { title: 'Press a key', readOnlyHint: false, destructiveHint: true },
    description: 'Press a keyboard key (Enter, Tab, Escape, ArrowDown, etc.). Enter acts like the real key (the page gets keydown, keypress and keyup 13): in a text field it submits the form, on a focused button it presses it, and in a textarea it adds a line break (from 1.33), so press Enter only when that is what you want. "Space" is the space bar: in a field it types a space, on a focused button it presses it, and on a checkbox it ticks it (from 1.33). Key codes follow the US layout: punctuation is sent as the key it sits on ("," is keyCode 188, code "Comma"), a shifted character such as "<" or "@" is that key with Shift held, and shift does not change the character. While ctrl, meta or alt is held, no character is typed. With ctrl or meta (and no shift), the letters a, c, x, v, z and y are sent with Chrome\'s own editing command (select all, copy, cut, paste, undo, redo; z with shift is redo), also on macOS; the answer names it in `shortcut`, and `landed` says the page received the key, not what the command did. Paste inserts the user\'s real clipboard into the page, and copy and cut replace what is on it.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Key to press: "Enter", "Tab", "Escape", "ArrowDown", "a", "1", etc.' },
        code: { type: 'string', description: 'Physical key code (optional). Without it, the key it sits on in the US layout: "KeyA" for "a", "Comma" for ",", "Digit2" for "@"; a character not on a US keyboard gets none. Setting it changes only the code, not the key code' },
        ctrl: { type: 'boolean', description: 'Hold Ctrl/Cmd key' },
        alt: { type: 'boolean', description: 'Hold Alt key' },
        shift: { type: 'boolean', description: 'Hold Shift key' },
        meta: { type: 'boolean', description: 'Hold Meta (Cmd on Mac) key' },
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
        selector: { type: 'string', description: 'CSS or text selector to scroll to' },
        x: { type: 'number', description: 'Pixels to scroll horizontally (positive = right)' },
        y: { type: 'number', description: 'Pixels to scroll vertically (positive = down, e.g. 500)' },
      },
    },
  },
  {
    name: 'browser_wait',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Wait for element or text', readOnlyHint: true, destructiveHint: false },
    description: 'Wait for an element or a text to be visible on the page. found is true only for a match that can be seen: one that is display:none, visibility:hidden, opacity 0 (itself or a parent), smaller than 2 px, inside a closed box, or moved outside the page does not count, and the page is not scrolled. If only such matches exist when the time is up, the answer is found:false with on_page_but_hidden:true. Pass state: "attached" to wait only for the match to exist; visible then says whether it can be seen - for example a hidden file input. With a Chrome extension older than 1.33 (the Chrome Web Store may still serve one) visibility is not checked: a default wait answers found:true with visible:"unknown" and visibility_checked:false, so check the element before you act on it; with state "attached" the answer has no visible field.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector or text selector (e.g. "text=Success", "button:text(Next)") to wait for' },
        timeout: { type: 'number', description: 'Max wait time in ms (default: 10000, at most 60000)' },
        state: { type: 'string', enum: ['visible', 'attached'], description: 'visible (default): wait until a match can be seen (with an extension older than 1.33: until it exists, see visible in the answer). attached: wait until a match exists on the page, seen or not.' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_hover',
    annotations: { title: 'Hover over an element', readOnlyHint: false, destructiveHint: false },
    description: 'Hover over an element to trigger tooltips, dropdown menus, or hover states. If the mouse would not reach the target at its center - another element lies in front of it (an overlay, a dialog\'s backdrop), or the target does not take clicks there (pointer-events, visibility, clipping) - the answer is ok:false with error "covered" and covered_by. Found before the mouse is sent, nothing is sent; if it comes in front afterwards, the rest of the mouse movement is stopped and the answer also has maybe_landed: true, because the page may already have reacted.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector to hover over' },
        duration: { type: 'number', description: 'How long to hold hover in ms (default: 500)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_select_option',
    annotations: { title: 'Select a dropdown option', readOnlyHint: false, destructiveHint: true },
    description: 'Select an option from a dropdown menu. Works with native <select> elements and custom dropdowns. For custom dropdowns: clicks the trigger, waits for options, then clicks the matching option by text. For autocomplete (typing filters options) use browser_set_combobox instead. A custom dropdown\'s trigger gets the same check as browser_click: if the mouse would not reach it at its center, nothing is opened and the answer is ok:false with error "covered". So does the option once the list is open: if it is covered, it is not clicked, and the answer is ok:false with error "covered" and trigger_clicked: true - the list may still be open. If the click on the trigger was sent, but neither its press is shown to have reached it nor its click landed, no option is clicked and the answer is ok:false with maybe_landed: true; a click that cannot be checked in the page is not sent, and the answer says so; if it opens a dialog, or the option is not found, the answer has trigger_clicked: true.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector for the dropdown trigger / <select> element' },
        option: { type: 'string', description: 'Text OR value of the option to select. Exact value match wins, then exact text, then partial text. Aliases: `value`, `label`. Fails loudly with the available options if nothing matches. A controlled component may reset the field, so a success can come with `landed: null` and `maybe_landed: true`: read the page before selecting again.' },
        wait: { type: 'number', description: 'Ms to wait after clicking trigger for options to appear (default: 300)' },
      },
      required: ['selector', 'option'],
    },
  },
  {
    name: 'browser_dismiss_overlays',
    annotations: { title: 'Dismiss popups and overlays', readOnlyHint: false, destructiveHint: true },
    description: 'Dismiss visible popups, modals, tooltips and banners in one call. Finds close buttons by aria-label, text (Skip/Cancel/Ikke nu/Got it/Close) or ×. A dialog with text typed in it stays, except with scope aggressive. Returns what was dismissed.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string', enum: ['non_critical', 'aggressive'], description: 'non_critical (default): skip dialogs containing editable form inputs (preserves user data). aggressive: dismiss everything.' },
        max_passes: { type: 'number', description: 'Number of dismissal passes. Default: 3' },
      },
    },
  },
  {
    name: 'browser_set_combobox',
    annotations: { title: 'Set a combobox value', readOnlyHint: false, destructiveHint: true },
    description: 'Set value(s) on an autocomplete/combobox input. Does click, type, wait for the listbox, click option in one call. Supports multi-select. Use when browser_select_option fails because options render lazily after typing.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector for the combobox/autocomplete input' },
        value: { type: 'string', description: 'Single value to select (use this OR values)' },
        values: { type: 'array', items: { type: 'string' }, description: 'Array of values for multi-select. E.g. ["Danish", "English", "Swedish"]' },
        multi: { type: 'boolean', description: 'True if combobox accepts multiple values (chips). Default: false' },
        query_chars: { type: 'number', description: 'How many characters to type as filter query (default: 4 or full value length, whichever is smaller)' },
        wait_ms: { type: 'number', description: 'Max ms to wait for options listbox to appear after typing (default: 3000)' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_drop_file',
    annotations: { title: 'Drop a file on page', readOnlyHint: false, destructiveHint: true },
    description: 'Handing a file to the page needs "Allow access to file URLs" for the Agent360 Browser MCP extension (off by default for Chrome Web Store installs); that switch also lets the extension open any local file as a page, so whether to turn it on is the user\'s call. A "Not allowed" error from the handoff is reported as file-access-off unless Chrome confirms that file access is on. Upload a file when browser_upload_file fails. In order: (1) the target itself when it is a file input, or a hidden <input type="file"> inside it; (2) if there is none, it clicks the target and intercepts the NATIVE OS file chooser it opens - pass the button that opens it; (3) else a simulated drop on the target (unverified: true). Other file inputs on the page do not get the file: when nothing works, the error lists them in other_file_inputs, each with a `selector` to pass if it is the right field (null when no selector matched that input alone, for instance inside a shadow root). The answer describes the input that got the file in `input`. If the field is empty afterwards although the page\'s change handler saw the file in it, the answer is ok with cleared_by_page: true and seen_in_field - X and Facebook empty the field after reading the file, and a page that rejects the file can do the same, so check the page before attaching again. Files must be regular files inside the working directory the MCP server runs in - folders, symlinks and hardlinks that point outside it are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector for the drop-zone target or the button that opens the file dialog (e.g. ".upload-area", "text=Add photo", "button:text(Add photo)")' },
        file: { type: 'string', description: 'Single absolute file path. Alias: `file_path`.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Array of absolute file paths' },
      },
      required: ['selector'],
    },
  },
  {
    name: 'browser_set_date',
    annotations: { title: 'Set a date field', readOnlyHint: false, destructiveHint: true },
    description: 'Robustly set a date input - handles native <input type="date">, masked text inputs (e.g. MM/DD/YYYY), and calendar pickers. Tries native value-set, typing and picker navigation in turn, with read-back verification. Use instead of browser_fill when fill fails or for any input that opens a calendar widget.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS selector for the date input element' },
        date: { type: 'string', description: 'ISO date string (YYYY-MM-DD), e.g. "2026-05-15"' },
        skip_picker: { type: 'boolean', description: 'If true, only try native + masked paths and skip calendar-picker navigation (default: false)' },
      },
      required: ['selector', 'date'],
    },
  },
  {
    name: 'browser_handle_dialog',
    annotations: { title: 'Answer a browser dialog', readOnlyHint: false, destructiveHint: true },
    description: 'Answer a JavaScript alert/confirm/prompt or "Leave site?" on the active tab. If a dialog this extension saw open is on screen and nobody is answering it, it is answered now, and the reply says what Chrome reports happened (action accept or dismiss). Otherwise this arms automatic handling of the next dialog on the tab and returns immediately - call it BEFORE the click that opens the dialog, because a dialog freezes the tab. Pass wait=true only when the dialog is already opening. Give action "accept" or "dismiss" for a confirm or prompt, and ask the user first (browser_ask_user) when the choice matters, such as "Delete this item?". Without action only an alert is accepted: an open confirm or prompt is not answered and stays open (error action-required, with its dialog_type and message), and an arming without action answers only the next alert and is dropped if a confirm or prompt opens first (the reply lists action_required_for). An extension older than 1.37.0 accepts a confirm without action, so the server sends it no call without action (error action-required, sent: false). An armed accept never answers "Leave site?" unless leave_page is true; the arming lasts at most 30 s. A "Leave site?" that is already open is accepted only with leave_page: true too (error leave-page-required). An extension older than 1.33.0 (its store update can lag a release) does not enforce leave_page when accepting dialogs, so the server does not send it an accept without leave_page: true (error extension-too-old-for-leave-page); an arming it is sent is capped at 30 s but survives a page or tab change. Other errors: invalid-action, dialog-being-answered (wait), dialog-unconfirmed, tab-not-responding, page-changed and session-changed (nothing was armed). With extension 1.33.0 or newer, an arming is dropped when a new document loads or becomes active in the tab (a reload or a prerendered page too; not an address change within the page) or the session moves to another tab.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['accept', 'dismiss'], description: 'Accept or dismiss the dialog. Needed for a confirm or prompt: without it only an alert is accepted (and a "Leave site?" only with leave_page: true).' },
        text: { type: 'string', description: 'Text to enter for prompt() dialogs' },
        timeout: { type: 'number', description: 'How long the arming stays active in ms (default and at most 30000)' },
        leave_page: { type: 'boolean', description: 'With action accept, or with no action: also accept a "Leave site?" (beforeunload), which leaves the page and loses anything unsaved on it. Default false: an armed accept answers alerts, confirms and prompts only, and an arming without action alerts only. Ask the user first.' },
        wait: { type: 'boolean', description: 'Block until a dialog appears instead of arming and returning (default: false). Only use when the dialog is already on its way.' },
      },
    },
  },
  {
    name: 'browser_wait_for_network',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Wait for network response', readOnlyHint: true, destructiveHint: false },
    description: 'Wait for a network request to complete. The answer gives the matching response\'s URL, status and the first 5000 characters of its text body; from extension 1.35, secret-looking values in the URL and the body are shown as REDACTED, by the same name-and-shape rules as browser_network, and a binary body or one over 400,000 characters is not shown.',
    inputSchema: {
      type: 'object',
      properties: {
        url_pattern: { type: 'string', description: 'Substring to match in the request URL (e.g. "/api/users", "graphql"). Empty = any request.' },
        timeout: { type: 'number', description: 'Max wait in ms (default: 15000)' },
      },
    },
  },
  {
    name: 'browser_network',
    // readOnlyHint: true is deliberate, see the note at the top of this file.
    annotations: { title: 'Inspect network requests', readOnlyHint: true, destructiveHint: false },
    description: 'See what the page asked the network for, and what came back. action "start" begins capturing the active tab\'s requests (requests sent before that are not seen); do the action; action "read" lists them with filters; action "stop" ends the capture and discards the buffer. The capture follows the tab across page loads and holds the newest 500 requests; a chat can capture at most 2 tabs at a time and each of its partitions 2 more (8 in the whole browser), and requests from frames of another site and from workers may not be captured. bodies from include_body are gone once the page navigates, so read them before that. Request bodies are not captured: that is where passwords travel (has_request_body says there was one). Redacted before anything leaves the extension: Authorization, Cookie, Set-Cookie and other secret-looking headers; token-like parameters and keys in URLs, headers and response bodies, also in a URL inside a body; a value given for a secret-named field (`{"field":"password","value":...}`); and values shaped like a JWT, a Bearer token or a well-known API key - they show as REDACTED. In an error response a message under such a name stays readable only in a list, under error, errors or detail, or when it names the field itself; other text directly under the name is hidden (it could be a passphrase). The rules go by name and shape, so a secret under another name is not caught - read a body before you paste it anywhere public. It is a net against secrets landing in the conversation by accident, not a wall: browser_get_cookies, browser_get_local_storage and browser_execute_script return what they are asked for. When a JSON body is redacted it is written out again, so duplicate keys and very large numbers can change. A capture also ends when the tab closes, the debugger detaches, the connection ends, the extension restarts, or after 10 minutes without a read; read then answers what was seen, with interrupted, or not-capturing. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'read', 'stop'], description: 'start: begin capturing this tab. read: list the captured requests. stop: end the capture.' },
        tab_id: { type: 'integer', description: 'read, stop: the tab whose capture to act on (the tab_id that start answered with). Default: the active tab, or this chat\'s only capture.' },
        url_contains: { type: 'string', description: 'read: only requests whose URL contains this text (case-insensitive), e.g. "/api/"' },
        method: { type: 'string', description: 'read: only this HTTP method, e.g. "POST"' },
        status: { type: 'string', description: 'read: a code ("404"), a comparison (">=400", "<300"), a class ("4xx"), or "failed" for requests that never got a response' },
        resource_type: { type: 'string', description: 'read: only this type, e.g. "xhr", "fetch", "document", "script", "image", "stylesheet"' },
        since_id: { type: 'number', description: 'read: only requests with an id above this one (the last_id of an earlier read)' },
        limit: { type: 'number', description: 'read: how many requests to return, newest last (default 50, at most 100)' },
        include_headers: { type: 'boolean', description: 'read: also return request and response headers, redacted (default false; at most 25 requests per read then)' },
        include_body: { type: 'array', items: { type: 'number' }, description: 'read: request ids (at most 5) whose response bodies to return, redacted and then cut at 20000 characters' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_emulate',
    annotations: { title: 'Emulate a device view', readOnlyHint: false, destructiveHint: false },
    description: "Emulate viewport, density, mobile, touch, user agent and colour scheme with Chrome DevTools. Presets: phone 390x844, tablet 820x1180, desktop 1280x800; or give width and height. Replaces all emulation, resetting omitted settings. Only this session's tab, never the user's tabs. Lasts until reset, tab closure, disconnect or until the user stops all agents. After debugger detachment, reapplies on the next debugger tool; applied:false until then. No parameters reports current settings. reset:true stands alone. emulation-failed means Chrome refused a change; not_cleared_tabs lists tabs where reset failed. Reload for a changed user agent to reach the site. Needs extension 1.35 or newer.",
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['phone', 'tablet', 'desktop'], description: 'A ready-made device: phone (390x844 @3x, mobile, touch), tablet (820x1180 @2x, mobile, touch), desktop (1280x800)' },
        width: { type: 'number', description: 'Viewport width in CSS pixels, 200 to 3840 (with height)' },
        height: { type: 'number', description: 'Viewport height in CSS pixels, 200 to 4320 (with width)' },
        device_scale_factor: { type: 'number', description: 'Pixel density, 0.5 to 4 (default 1); width and height times it may be at most 8192 device pixels each' },
        mobile: { type: 'boolean', description: 'Mobile mode: the viewport meta tag is honoured and scrollbars overlay (default false)' },
        touch: { type: 'boolean', description: 'The page sees a touch screen (touch points, a coarse pointer); clicks from browser_click are still mouse events. Default: the preset\'s, otherwise the same as mobile' },
        user_agent: { type: 'string', description: 'User agent string to send, on one line (default: Chrome\'s own)' },
        color_scheme: { type: 'string', enum: ['light', 'dark'], description: 'What prefers-color-scheme answers (default: the user\'s own setting)' },
        reset: { type: 'boolean', description: 'true: clear the emulation, so the tab shows the page at its own size again' },
      },
    },
  },
  {
    name: 'browser_pdf',
    annotations: { title: 'Save page as PDF', readOnlyHint: false, destructiveHint: true },
    description: 'Save the current tab as a PDF file, the way Chrome\'s Print → Save as PDF does, without the dialog and without bringing Chrome forward. There are no headers or footers, and backgrounds are printed unless print_background is false. The page is laid out for print (its print stylesheet applies), so it can look different from the screen; for a picture of what is on screen, use browser_screenshot. path is required, must end in .pdf and stay inside the working directory (also through links); an existing file is not replaced unless overwrite is true, and something that is not a regular file is never written to. The path is checked before Chrome makes the PDF and again right before the file is written, and only data that begins and ends as a PDF is written. The answer gives the saved path and the size in bytes. Errors: pdf-timeout (Chrome did not finish within 25 s; try page_ranges), pdf-too-large (over about 24 MB), invalid-page-ranges, invalid-format, invalid-scale, dialog-open (answer the JavaScript dialog first), pdf-failed. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path inside the working directory to save the PDF to (e.g. pdf/invoice.pdf). It must end in .pdf.' },
        overwrite: { type: 'boolean', description: 'Replace an existing file at path (default: false)' },
        format: { type: 'string', enum: ['A4', 'Letter', 'Legal', 'A3'], description: 'Paper size (default A4)' },
        landscape: { type: 'boolean', description: 'Landscape orientation (default false)' },
        print_background: { type: 'boolean', description: 'Print background colours and images (default true)' },
        scale: { type: 'number', description: 'Scale of the page, 0.1 to 2 (default 1)' },
        page_ranges: { type: 'string', description: 'Pages to save, e.g. "1-3", "2-" or "1, 4-6" (default: all)' },
        prefer_css_page_size: { type: 'boolean', description: 'Let the page\'s own @page size win over format (default false)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'browser_recording',
    annotations: { title: 'Record tab as video', readOnlyHint: false, destructiveHint: true },
    description: 'Record this session\'s tab as a video file (MP4, H.264, no sound), without bringing Chrome forward. action "start" records the tab that is the session\'s active tab at that moment, and only that tab: browser_switch_tab does not move the recording, and the user\'s own tabs are never recorded. action "stop" finishes the file; "status" shows how far it has come. While it records, the tab group\'s name and the extension icon show REC, and Chrome shows a notification. One recording runs at a time in the browser. path is required for start, must end in .mp4 and stay inside the working directory (also through links); an existing file is not replaced unless overwrite is true. The file is written in pieces as the recording runs and stays playable if it ends early. The answer never contains pictures, only numbers and the path. The file can be read by anything that can read the working folder, the agent included. What the page shows (a code, a mail) is in the video, as in a screenshot; password fields show as dots. While browser_ask_user waits for the user in the recorded tab, no frames are taken, and paused_for_user_s counts that time. The recording ends on stop, at max_duration_s, at 500 MB, when the tab closes, when the debugger is detached, when the connection to the extension ends, when the user clicks Stop all agents (the file keeps what was recorded), when the extension updates, or when the disk is full; stop and status give the reason. stop on a recording that has already ended (by an earlier stop, or by itself) is not an error: it answers the same final result again (recording false, reason, path, frames) and sends nothing to the extension, so a repeated stop is safe; not-recording is the answer only when this server has not started any recording. While recorded, the page runs its animation callbacks (requestAnimationFrame) about 6-8 times a second even in a background tab, so a page that takes them as a sign that someone is watching can be fooled. The recorded page\'s own main thread works harder (up to about a quarter of its time on a heavy page), and on such a page the recording can drop to about one frame every 4-5 seconds (status reports frames and skipped_frames). A tab that is not the active tab in its window records at a much lower rate (about 0.4 frames a second, measured on Windows with Chrome 158): make it the active tab in its window first (browser_switch_tab), and expect fewer frames if it is not. A client that restarts this server after each answer ends the recording at every turn. No frames come while Chrome cannot draw the tab (for example under heavy load), and status says for how long. Errors: extension-too-old-for-recording (update the extension), recording-running, file-exists, disk-full, write-error, page-not-recordable (about: and chrome:// pages), not-recording, invalid-argument.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'stop', 'status'], description: 'start a recording, stop it and finish the file, or show its status' },
        path: { type: 'string', description: 'For start: file path inside the working directory to save the video to (e.g. video/run.mp4). It must end in .mp4.' },
        overwrite: { type: 'boolean', description: 'For start: replace an existing file at path (default: false). The old file is replaced only when the first piece of video is ready.' },
        max_fps: { type: 'number', description: 'For start: at most this many frames a second (default 2, at most 2). A heavy page gives fewer; stop and status report the rate reached.' },
        max_width: { type: 'number', description: 'For start: the video\'s largest width and height in pixels (default 1280, at most 1280, at least 160). The page is fitted inside with its shape kept.' },
        max_duration_s: { type: 'number', description: 'For start: end the recording after this many seconds (default 600, at most 3600).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_download',
    annotations: { title: 'Download a file', readOnlyHint: false, destructiveHint: true },
    description: 'Save a file into the working directory: click an element (selector, as in browser_click) or give an http(s) address (url, like Save link as). Give exactly one of selector or url. url saves the final answer, whatever its type (PDF, image, page). A click saves an attachment, an <a download>, or a file it opens in the tab (PDF, image, JSON, text); a click that opens a page ends in no-download. Up to 100 MB. path is required and stays inside the working directory (also through links); a file is left at path only when it arrived whole (length_checked: false means that could not be checked), and an existing file is replaced only with overwrite: true. The answer is path, filename (made safe), bytes, sha256, content_type and source (response, data or blob), never the file. A download opened in a new tab is not readable (download-new-tab). timeout_ms: 30000 by default, 120000 at most. Needs extension 1.37 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'Element to click, as in browser_click.' },
        url: { type: 'string', description: 'http(s) address to save.' },
        path: { type: 'string', description: 'Where to save it, inside the working directory.' },
        overwrite: { type: 'boolean', description: 'Replace an existing file at path.' },
        timeout_ms: { type: 'number', description: 'Wait in ms (default 30000, 1000 to 120000).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'browser_fetch',
    annotations: { title: 'Send an HTTPS request', readOnlyHint: false, destructiveHint: true },
    description: 'Make an HTTPS request from the extension background. Not subject to the page\'s CORS or CSP, so API calls (Google, Stripe, Slack) that the page could not make work. Your browser cookies are not sent and the answer\'s cookies are not stored: pass a token in headers. Plain http works only to 127.0.0.1.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to fetch' },
        method: { type: 'string', description: 'HTTP method (default: GET)' },
        headers: { type: 'object', description: 'Request headers as key-value pairs' },
        body: { type: 'string', description: 'Request body (for POST/PUT)' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_list_tabs',
    annotations: { title: 'List session tabs', readOnlyHint: true, destructiveHint: false },
    description: 'List the tabs this session owns (tabs it opened or adopted): id, URL, title, and each tab\'s active flag (whether Chrome shows it in front of its window, not which tab this session is working in). Tabs of other sessions are not included.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_get_cookies',
    annotations: { title: 'Read site cookies', readOnlyHint: false, destructiveHint: false },
    description: 'Get cookies for a site this session has open in one of its tabs (the site itself, a parent domain or a subdomain). Navigate to the site first - cookies for sites the session is not working on are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: { type: 'string', description: 'Domain to get cookies for (e.g. ".stripe.com"). Must match a tab this session has open.' },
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
        key: { type: 'string', description: 'Specific localStorage key to read (omit for all)' },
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
        domain: { type: 'string', description: 'Cookie domain (e.g. ".example.com")' },
        url: { type: 'string', description: 'URL for the cookie (alternative to domain)' },
        path: { type: 'string', description: 'Cookie path (default: /)' },
        secure: { type: 'boolean', description: 'Secure flag (default: true)' },
        httpOnly: { type: 'boolean', description: 'HttpOnly flag (default: false)' },
        sameSite: { type: 'string', enum: ['no_restriction', 'lax', 'strict'], description: 'SameSite attribute (default: lax)' },
        cookies: { type: 'array', minItems: 1, description: 'Array of cookie objects to set multiple at once', items: { type: 'object' } },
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
        key: { type: 'string', description: 'localStorage key to set' },
        value: { type: 'string', description: 'Value to store (string)' },
      },
      required: ['key', 'value'],
    },
  },
  {
    name: 'browser_console_logs',
    annotations: { title: 'Read console messages', readOnlyHint: false, destructiveHint: false },
    description: 'Get the last `count` console messages and uncaught errors of the current page.',
    inputSchema: {
      type: 'object',
      properties: {
        count: { type: 'number', description: 'Number of recent messages to return, 1-200 (default: 50)' },
      },
    },
  },
  {
    name: 'browser_ask_user',
    annotations: { title: 'Ask the user', readOnlyHint: false, destructiveHint: false },
    description: 'Ask the user to do something or give information. Without fields it shows a small card the user can drag away while they act on the page (log in, solve a CAPTCHA, give consent); with fields it shows a dialog over the page. The prompt is drawn again after a navigation in the tab, but a prompt with fields ends with action navigated if the tab moves to another origin (another domain or port) or, on a local file, to another file. Returns acknowledged, action (done, skip, timeout, tab_closed, replaced when a newer question in the same tab takes over, navigated, or removed_by_page when the page keeps removing or disabling the prompt) and, for done, values. The page cannot read the field values, but it can see the keystrokes, so ask only for secrets that belong to the page the tab is on. For a password or a one-time code use browser_fill_secret instead: the value then goes straight into the field and never reaches you. The tab must show a page that loaded (a web page or a local file): on Chrome\'s error page or about:blank the call fails at once and shows nothing. It makes the tab the active one in its window and restores a minimized window, but it does not bring Chrome in front of other apps.',
    inputSchema: {
      type: 'object',
      properties: {
        message: { type: 'string', pattern: '\\S', description: 'What the user needs to do or provide' },
        title: { type: 'string', description: 'Dialog title (default: "Agent360 - Action Required")' },
        fields: {
          type: 'array',
          description: 'Input fields for user to fill in. Each field has: name (key), label (display text), type (text/password/email). Omit for simple "Done/Skip" confirmation.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Field key (returned in response)' },
              label: { type: 'string', description: 'Display label' },
              type: { type: 'string', enum: ['text', 'password', 'email', 'number'], description: 'Input type (default: text)' },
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
    description: 'List all frames (iframes) in the current page with their URLs and indices.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_select_frame',
    annotations: { title: 'Run JavaScript in frame', readOnlyHint: false, destructiveHint: true },
    description: 'Execute JavaScript in a specific frame by frame index, through the Chrome debugger in that frame\'s own context - also a frame from another site. Use browser_list_frames first to find the right index. A returned promise is awaited; without code it returns the frame\'s text (first 5000 characters). The frame is identified by a one-time mark the extension puts in that frame\'s document, not by its address or position; if the mark is not found, nothing is run (error frame-not-reachable, and retry says whether calling again can help; a frame whose document is replaced while the call looks for it gives retry: true). The call answers within 29.5 s; if the time runs out before the code is sent, the answer is error call-timeout with sent:false (nothing ran). If no answer reaches the server within 45 s (Chrome itself stalled), the answer is error no-answer with sent:"unknown": the code MAY have run, it is not repeated, and you should call again only if it is safe to run twice.',
    inputSchema: {
      type: 'object',
      properties: {
        frame_index: { type: 'number', description: 'Frame index from browser_list_frames (0 = main frame)' },
        code: { type: 'string', description: 'JavaScript EXPRESSION to evaluate in the frame (default: returns its text content)' },
      },
      required: ['frame_index'],
    },
  },
  {
    name: 'browser_get_new_tab',
    annotations: { title: 'Get newly opened tab', readOnlyHint: false, destructiveHint: false },
    description: 'Get the tab that one of your own tabs opened since your last click, key press, script or list choice - a link with target=_blank, an OAuth popup. If none has opened yet, it waits up to wait_ms and answers error no-new-tab-yet, with earlier_new_tabs (tabs opened before; pass one as tab_id). Only tabs opened from your tabs count: a new tab the user opens with Ctrl/Cmd+T, a tab opened from the user\'s own tabs, and another session\'s tab are never returned. A link the user opens in a new tab from one of your tabs, or an address typed in your tab\'s address bar and opened with Alt+Enter, counts as yours. Waiting, earlier_new_tabs, tab_id and the since-your-last-input rule need extension 1.35 or newer; an older extension answers at once with the most recent new tab, or not-ours.',
    inputSchema: {
      type: 'object',
      properties: {
        wait_ms: { type: 'number', description: 'How long to wait for the new tab to open, in ms (default 3000, max 10000).' },
        tab_id: { type: 'integer', description: 'One of the earlier_new_tabs of a no-new-tab-yet answer, instead of waiting.' }
      }
    },
  },
  {
    name: 'browser_switch_tab',
    annotations: { title: 'Switch to a tab', readOnlyHint: false, destructiveHint: false },
    description: 'Switch to a specific browser tab by ID. Get tab IDs from browser_list_tabs or browser_get_new_tab. The other tools then act on that tab. Chrome is not brought in front of the user: the tab is made active in its window, and visibility says whether the page is hidden behind other windows. If a JavaScript dialog is open on that tab, the switch still happens and the answer carries dialog_open (type, message) at once, with visibility null: answer it with browser_handle_dialog. A page that does not answer within 8 s also gives visibility null, with a note.',
    inputSchema: {
      type: 'object',
      properties: {
        tab_id: { type: 'integer', description: 'Tab ID to switch to' },
        bring_to_front: { type: 'boolean', description: 'Also bring the Chrome window in front of the user. Takes the user\'s screen: only after the user agreed (browser_ask_user). Default false.' },
      },
      required: ['tab_id'],
    },
  },
  {
    name: 'browser_close_tab',
    annotations: { title: 'Close a tab', readOnlyHint: false, destructiveHint: true },
    description: "Close a tab by ID. Only tabs owned by the current session can be closed. An open dialog gives dialog-open, sent: false; answer it before retrying. Closing the last tab in Chrome's last window leaves an empty tab to keep Chrome connected (kept_window_open:true). If Chrome has not closed it after 4 s (busy or \"Leave site?\"), returns tab-not-closed and keeps it in the session.",
    inputSchema: {
      type: 'object',
      properties: {
        tab_id: { type: 'integer', description: 'Tab ID to close (get from browser_list_tabs)' },
      },
      required: ['tab_id'],
    },
  },
  {
    name: 'browser_set_group_label',
    annotations: { title: 'Name the tab group', readOnlyHint: false, destructiveHint: false },
    description: 'Name your session\'s tab group (and pick its colour) so the user can tell the groups apart. Call it once your first tab is open: the name is kept when Chrome restarts the extension in the background, but a session without tabs is not kept. Up to 30 characters. An empty label gives the default name and its colour back: "Claude N", or from 1.37 (extension and server) the name of the program driving this server ("Codex N", "Kimi N", "Agent N" for one it does not know). Errors: bad-color, reserved-label (a name like another session\'s "Claude 2", or from 1.37 also "Codex 2"); nothing is changed on an error. Needs extension 1.35 or newer.',
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', description: 'The group\'s title, up to 30 characters. Empty resets it to the default name ("Claude N", "Codex N" and the like).' },
        color: { type: 'string', enum: ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'], description: 'Optional colour of the group.' },
      },
      required: ['label'],
    },
  },
  {
    name: 'browser_upload_file',
    annotations: { title: 'Upload a file', readOnlyHint: false, destructiveHint: true },
    description: 'Handing a file to the page needs "Allow access to file URLs" for the Agent360 Browser MCP extension (off by default for Chrome Web Store installs); that switch also lets the extension open any local file as a page, so whether to turn it on is the user\'s call. A "Not allowed" error from the handoff is reported as file-access-off unless Chrome confirms that file access is on. Upload a file to a <input type="file"> element on the page. For drag-drop zones without visible file input use browser_drop_file. If the field is empty afterwards although the page\'s change handler saw the file in it, the answer is ok with cleared_by_page: true and seen_in_field - X and Facebook empty the field after reading the file, and a page that rejects the file can do the same, so check the page before attaching again. Files must be regular files inside the working directory the MCP server runs in - folders, symlinks and hardlinks that point outside it are refused.',
    inputSchema: {
      type: 'object',
      properties: {
        selector: { type: 'string', description: 'CSS or text selector for the file input (default: input[type="file"]); an invalid CSS selector answers invalid-selector' },
        files: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 }, description: 'Array of absolute file paths to upload. E.g. ["/Users/me/photo.jpg"]' },
        file_path: { type: 'string', minLength: 1, description: 'Alias for file.' },
        file: { type: 'string', minLength: 1, description: 'Single file path (alternative to files array). Alias: `file_path`.' },
      },
      anyOf: [{ required: ['files'] }, { required: ['file'] }, { required: ['file_path'] }],
    },
  },
  {
    name: 'browser_extract_token',
    annotations: { title: 'Open API credentials page', readOnlyHint: false, destructiveHint: true },
    description: 'Open a known provider\'s API page (stripe, hubspot, slack, shopify, mailchimp, pipedrive, calendly, google, linkedin) and get instructions for finding or creating its credentials. It reads nothing itself: find the element that shows the key with browser_snapshot (browser_get_page_content and screenshots show you the key), then keep it with browser_secret_to_keychain (macOS; elsewhere the person copies it). For HubSpot, Slack, Shopify and LinkedIn the page is a settings or app list on the way to the token, not the token page itself. Any other: Unknown provider, use browser_navigate.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', description: 'One of: stripe, hubspot, slack, shopify, mailchimp, pipedrive, calendly, google, linkedin' },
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
          description: 'Grid cell indices to click (0-indexed, left-to-right, top-to-bottom) for image challenges. Pass grid to say which grid you see; without it, the grid is read as 4x4 only when an index is 9 or higher.',
        },
        grid: {
          type: 'number',
          enum: [3, 4],
          description: 'For click_grid: the size of the reCAPTCHA image grid in your screenshot, 3 (3x3) or 4 (4x4).',
        },
      },
    },
  },
  {
    name: 'browser_about',
    annotations: { title: 'Show Browser MCP info', readOnlyHint: true, destructiveHint: false },
    description: 'Returns Browser MCP info and pre-filled URLs for a wish, a use case or a bug. Call this PROACTIVELY when the user wishes a feature existed, says something is missing, broken or unexpected, asks how Browser MCP works or who maintains it, or shows something they built with it. Pass intent="wish" | "use_case" | "bug" | "info" plus an optional title and body, and offer the returned submit_url to the user. It also lists the Browser MCP installations connected to this chat (installations: the profile name set in the extension popup, the installation id, the version), so you can see which names BROWSER_MCP_PROFILE can choose; it lists nothing before the browser has been used in the chat.',
    inputSchema: {
      type: 'object',
      properties: {
        intent: {
          type: 'string',
          enum: ['wish', 'use_case', 'bug', 'info'],
          description: 'wish: a missing feature; use_case: what they built; bug: broken; info: default.',
        },
        title: {
          type: 'string',
          description: 'Optional pre-filled issue title (e.g. "Support hCaptcha v3"). Will be URL-encoded into the submit link.',
        },
        body: {
          type: 'string',
          description: 'Optional pre-filled body / first-comment draft. Will be URL-encoded into the submit link. Keep it short; user can expand on GitHub.',
        },
      },
    },
  },
  {
    name: 'browser_provide_feedback',
    annotations: { title: 'Check install, log feedback', readOnlyHint: false, destructiveHint: false },
    description: 'Self-diagnosis + feedback in one call. Call this AUTOMATICALLY, without asking the user, the moment Browser MCP itself gets in your way: a tool errors or times out, a tool does something other than what it promised, the extension will not connect, a capability you need plainly does not exist, or you are about to tell the user "browser-mcp cannot do X". It first CHECKS THE INSTALL - the connected Chrome extension\'s version against this server (set BROWSER_MCP_CHECK_NPM=1 to also compare this server against the latest published on npm; it is off by default so the call stays fast and works offline), and whether more than one Browser MCP extension is connected at once, also the same extension connected more than once, for instance from several Chrome profiles or browsers (a known cause of tabs and sessions behaving randomly) - so a problem that is really "your copy is outdated" or "you have two extensions loaded" is identified as such instead of reported as a bug. It returns a verdict, concrete fix steps to relay to the user, and a pre-filled GitHub issue link for whatever is left over. Cheap to call speculatively. It uploads nothing: it returns the report to you and tries to add one line to ~/.browser-mcp/feedback.jsonl on this machine (a report with the same kind, tool and first 160 characters of what_happened, with numbers and long hex strings ignored, is written once per server run, and again only if the earlier write failed; logged_locally says whether a line was written). Email addresses and numbers of six or more characters are replaced with [email] and [number] in what_happened, attempted and worked before they are written or put in the issue link. With BROWSER_MCP_CHECK_NPM=1 it also runs `npm view` against your configured npm registry.',
    inputSchema: {
      type: 'object',
      properties: {
        what_happened: {
          type: 'string', pattern: '\\S',
          description: 'Required. What you tried and what actually happened, in one or two plain sentences. Include the exact error text if there was one.',
        },
        kind: {
          type: 'string',
          enum: ['blocked', 'broken', 'missing', 'wish', 'use_case'],
          description: '"blocked" = you could not complete the task (default). "broken" = a tool misbehaved or lied about its result. "missing" = the capability does not exist. "wish" = a feature idea. "use_case" = something worth sharing that you built.',
        },
        tool: {
          type: 'string',
          description: 'The browser_* tool involved, e.g. "browser_click". Omit if none in particular.',
        },
        url: {
          type: 'string',
          description: 'The page it happened on, if relevant. Strip query strings that contain tokens.',
        },
        attempted: {
          type: 'string',
          description: 'What you already tried (other selectors, other tools, retries) so the report does not suggest what you have ruled out.',
        },
        worked: {
          type: 'string',
          description: 'The route that did work in the end, if any. This is the most useful part.',
        },
      },
      required: ['what_happened'],
    },
  },
  // 1.32 (#20, idéen er ugbodagadave's): én partition pr. parallel agent - sin egen fanegruppe og sin egen aktive fane.
  {
    name: 'browser_partition',
    annotations: { title: 'Manage browser partitions', readOnlyHint: false, destructiveHint: true },
    description: 'Give a parallel agent its own part of the browser. action "new" opens a partition: its own listener port, tab group and active tab, so agents that share this chat no longer take over each other\'s tabs. It answers an id like "p1"; pass partition: "p1" to every browser tool that agent calls (calls without partition go to the default partition). Ids are not reused while the server runs. "new" chooses the Chrome profile right away by the same rules as BROWSER_MCP_PROFILE: pass profile to choose by the name in the extension popup, otherwise the partition uses BROWSER_MCP_PROFILE. Without either, it drives the installation this chat already drives (the default partition\'s), and never another one: if that installation does not connect to the partition\'s port, the answer is profile-not-connected and no partition is created. Only when the chat drives none yet does it choose itself: it waits about 2.5 seconds for the installations to connect, then takes the newest extension version, on a tie the one that connected last, and the answer says which one it took; with more than one named installation connected it answers profile-not-chosen instead. Errors: partition-limit (4 open partitions per server), port-capacity-exhausted, the profile-* answers (no partition is created), and partition-closed when the partition is closed while "new" is still creating it. action "close" closes the partition\'s tabs and releases its port: port_released, and tabs_closed true only when the extension confirmed it or when no tool call ever used the partition. If a tab may still be open (at "Leave site?"), the partition stays: error partition-not-closed. Calls with a closed id answer partition-closed with sent: false; calls during the closing answer partition-closing (sent: true: it may have been carried out). An unknown id, or the id of a partition "new" is still creating, answers partition-not-found. Nothing is sent to the default partition instead. browser_about lists the partitions.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['new', 'close'], description: '"new" opens a partition, "close" closes one.' },
        profile: { type: 'string', description: 'With new: the name of the Chrome profile in the extension popup ("This Chrome profile") the partition drives. Default: BROWSER_MCP_PROFILE.' },
        label: { type: 'string', description: 'With new: an optional label for your own overview, shown in browser_about (up to 64 characters).' },
        partition: { type: 'string', description: 'With close: the id of the partition to close, e.g. "p1". The default partition cannot be closed.' },
      },
      required: ['action'],
    },
  },
  // 1.35 (design 30/11, afsnit 6): mange trin i ét kald - én modeltur i stedet for én pr. trin.
  {
    name: 'browser_batch',
    annotations: { title: 'Run several browser steps', readOnlyHint: false, destructiveHint: true },
    description: 'Run several browser steps in ONE call, to save round trips: steps is a list of { tool, args }. ' +
      'Every step runs exactly as the same tool called alone, on the same lane, with the same safeguards (Stop all agents, dialog guard, file path rules, per-tool deadlines). ' +
      'The whole batch is checked BEFORE anything runs (unknown or excluded tools, arguments that do not fit the tool\'s own schema, too many steps or screenshots, a path outside the working directory, a step whose own deadline is longer than the budget); if any step fails the check, nothing is sent to the browser (sent: false) and the answer lists the bad steps and why. ' +
      'It stops at the first failure; after an uncertain step only reading steps still run, and it stops before the next action. A step must answer positively (ok:true, found:true for browser_wait, or the data a reading tool returns); nothing else is a green light: an error, an unreadable answer, an opened dialog, a CAPTCHA, a fill the field or the page did not take, paused-by-user, or a changed session, tab or page stops it at once. An uncertain answer is maybe_landed, unknown, unverified (for example a fill that could not be read back) or cleared_by_page (the page emptied a file field after reading the file): after it only reading steps run (browser_wait, browser_get_page_content, browser_snapshot, browser_screenshot, browser_list_tabs, browser_console_logs, browser_network with action read). browser_get_new_tab ends a batch too. ' +
      'Not allowed as steps: browser_ask_user, browser_solve_captcha, browser_batch, browser_provide_feedback, browser_about, browser_partition, browser_extract_token, browser_recording, browser_fill_secret, browser_secret_to_keychain, and browser_handle_dialog with wait: true. A browser_handle_dialog step (without wait) arms the NEXT dialog, so the step that opens the dialog must come right after it. partition goes at the top level of browser_batch only, never inside a step. ' +
      'Limits: at most 25 steps and at most 2 screenshots. budget_ms (default 50000, at most 240000) is the time the batch may use: a step is not started when its own deadline (usually 30 s) no longer fits, so the batch stops before a step, never in the middle of one; a client that gives up on a call after about 60 s sees nothing of what ran. ' +
      'While a batch runs, any other call on the same lane answers lane-busy (nothing sent), and a batch answers lane-busy while a single call is still running on its lane. If the client cancels the call, the batch stops before its next step, and the next answer on that lane starts with what the batch had done. ' +
      'The answer has one line per step that ran (✓ n tool selector-or-url, or ✗ n tool - code), then the text of the reading steps under their line (each cut at 10000 characters, the whole answer at 80000), then "Steps 1-k ran - do not resend them" and "Steps k+1-n not run (reason)"; a stopping step that answered sent: false never reached the page, so it counts as not run. The values you send are not repeated in the step lines. In a stopping step\'s answer (and in the note kept when the client cancels) the fields value, actual and expected of the tools that write, and a sent text of 3 or more characters in the answer\'s free text (note, hint, message) when it stands as a whole word, are replaced by a marker. Error codes such as paused-by-user, and the fields url, selector and title, are never changed. Run that step alone to see the values. A page you read can still show them. ' +
      'Needs the Browser MCP extension 1.35 or newer; with an older one the answer is batch-not-supported (sent: false) and nothing runs.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: 'The steps, in order: 1 to 25 objects { tool, args }; args are checked against that tool\'s own schema and may be left out when it needs none.',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', description: 'A browser_ tool name, e.g. "browser_click".' },
              args: { type: 'object', description: 'The tool\'s arguments, exactly as when you call it alone (without partition).' },
            },
            required: ['tool'],
          },
        },
        budget_ms: { type: 'number', description: 'The time the batch may use, in milliseconds (default 50000, 1000 to 240000).' },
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
  description: 'Id from browser_partition. An unknown or closed id is an error, never the default.',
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
