/**
 * Every tool says whether it only reads or can change something (MCP 2025-11-25 tool annotations).
 *
 * Why: before this, 0 of the 47 tools had `annotations`. Codex, the ChatGPT desktop app and VS Code decide from the hint whether
 * a call needs a question first ("Tools without this hint are treated as write actions"), so a screenshot or a tab list asked
 * for permission as often as a click did. Plan 7.7 point 1 and 8.4 (a); fund/4-udvid-produktet.md row 1.
 *
 * The three lists below are written by hand, one reason per tool, from what the handler does in index.js and
 * extension/background.js - not from the tool's name. The test holds tools.js to them in both directions: a new tool has to be
 * put in a list (with its reason) before this test passes, and a changed hint has to change the list.
 *
 * SV_MCP_DIR points the test at another copy of mcp-server/ (used to show the test red against the old files); it is not set in
 * normal runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpDir = process.env.SV_MCP_DIR ? resolve(process.env.SV_MCP_DIR) : join(rod, 'mcp-server');
const { TOOLS } = await import(pathToFileURL(join(mcpDir, 'tools.js')).href);

// readOnlyHint: true, destructiveHint: false - the tool only observes.
const READ_ONLY = {
  browser_get_page_content: 'reads the page text or HTML through a script; nothing is changed',
  browser_snapshot: 'reads the elements of the page (role, name, selector, state) through the extension\'s own script; it clicks, types and scrolls nothing and changes nothing',
  browser_wait: 'polls the page for a selector or a text; it sends no input',
  browser_wait_for_network: 'listens for a response on the tab; it sends no request',
  browser_network: 'an observer: start, read and stop only control the capture of what the page already requests; the page is untouched',
  browser_list_tabs: 'lists the tabs the session owns',
  browser_list_frames: 'lists the frames of the page',
  browser_about: 'answers from the server alone: info, links and the connected installations; no browser involved',
};

// readOnlyHint: false, destructiveHint: false - changes only what the user sees of the session, no page data or files.
const VIEW_ONLY = {
  browser_extract_list: 'reads rows, but scrolls the list with real wheel events, which moves the view and can make a feed load more rows',
  browser_reattach_debugger: 'recovery: detaches and attaches the debugger on the session\'s own tab; no page data is touched',
  browser_scroll: 'moves the scroll position of the page',
  browser_hover: 'moves the mouse over an element, which opens tooltips and menus; nothing is pressed',
  browser_emulate: 'changes how the session\'s own tab is shown (size, user agent, colour scheme) until reset; no page data is touched',
  browser_ask_user: 'shows a prompt to the user and returns the answer; the page itself is not changed',
  browser_get_new_tab: 'hands a tab the session\'s tab opened to the session: it joins the session\'s tab group (and past 20 tabs the session\'s oldest own tab is closed), so it is not read-only',
  browser_switch_tab: 'makes another of the session\'s tabs the active one',
  browser_set_group_label: 'renames and recolours the session\'s tab group; an empty label puts the default back',
  browser_provide_feedback: 'checks the install and appends one line to ~/.browser-mcp/feedback.jsonl on this machine; it uploads nothing',
  browser_get_cookies: 'hands the raw session cookies of a site the session has open (its logins) to the agent, so the client must be able to ask first; it sets none and writes nothing',
  browser_get_local_storage: 'hands the raw localStorage of the page (often tokens) to the agent, so the client must be able to ask first; it writes none',
  browser_fill_secret: 'shows a card in the extension popup and, only after the user types the value there and taps Fill, types it into one field of the page; the agent never gets the value, and nothing is submitted, deleted or sent',
  browser_console_logs: 'on its first call it replaces the page\'s own console.log, warn, error and info with collectors, so it changes the page and is not read-only; it writes no page data or file',
};

// readOnlyHint: false, destructiveHint: true - can change or send something.
const ACTS = {
  browser_navigate: 'loads another address in the tab; unsaved work on the page can be lost',
  browser_screenshot: 'with `path` it writes a PNG inside the working directory, and replaces an existing file when overwrite is true; the picture itself only reads',
  browser_execute_script: 'runs any JavaScript in the page',
  browser_double_click: 'clicks twice on an element; the page decides what that does',
  browser_right_click: 'right-clicks an element; the page decides what that does',
  browser_click_xy: 'clicks at raw coordinates; the page decides what that does',
  browser_click: 'clicks an element; the page decides what that does (submit, delete, buy)',
  browser_fill: 'types a value into a field',
  browser_secret_to_keychain: 'after the user presses Save or Replace in the extension popup it writes a keychain item on this computer, and Replace overwrites an item Browser MCP made earlier; it reads one element, changes nothing on the page',
  browser_press_key: 'sends a key (Enter submits a form; ctrl+v pastes the clipboard)',
  browser_select_option: 'chooses an option in a dropdown, native or custom',
  browser_dismiss_overlays: 'clicks close, skip and cancel buttons on popups and dialogs',
  browser_set_combobox: 'types into a combobox and clicks the matching option',
  browser_drop_file: 'hands a file from this computer to the page',
  browser_set_date: 'sets a date field, through typing or a calendar picker',
  browser_handle_dialog: 'answers a JavaScript alert, confirm or prompt; an accepted confirm can be "Delete this item?"',
  browser_pdf: 'writes a PDF file on this computer, and replaces an existing one when overwrite is true',
  browser_recording: 'records the tab to an MP4 on this computer, and replaces an existing file when overwrite is true',
  browser_download: 'clicks an element or loads an address in the tab to get a file, writes it inside the working directory, and replaces an existing file when overwrite is true',
  browser_fetch: 'sends any HTTPS request, POST and PUT with a body included, from the extension',
  browser_set_cookies: 'writes cookies into the browser',
  browser_set_local_storage: 'writes localStorage on the page',
  browser_select_frame: 'runs JavaScript in a frame of the page',
  browser_close_tab: 'closes a tab; unsaved work in it is lost',
  browser_upload_file: 'hands a file from this computer to a file field on the page',
  browser_extract_token: 'navigates the tab to the provider\'s API page, so it can leave a page with unsaved work',
  browser_solve_captcha: 'click_checkbox and click_grid click inside the page (detect only reads)',
  browser_partition: 'new opens a port and a tab group; close closes the partition and all its tabs',
  browser_batch: 'runs any list of the tools above in one call, so it can do whatever they can',
};

const KIND = new Map([
  ...Object.keys(READ_ONLY).map((n) => [n, { readOnlyHint: true, destructiveHint: false }]),
  ...Object.keys(VIEW_ONLY).map((n) => [n, { readOnlyHint: false, destructiveHint: false }]),
  ...Object.keys(ACTS).map((n) => [n, { readOnlyHint: false, destructiveHint: true }]),
]);
const REASONS = { ...READ_ONLY, ...VIEW_ONLY, ...ACTS };
const names = TOOLS.map((t) => t.name);
// The hints alone: annotations.title is held by test/vaerktoej-titler.test.mjs.
const hints = ({ title, ...h } = {}) => h;

test('the three hand-written lists share no tool and each carries a real reason', () => {
  assert.equal(KIND.size, Object.keys(READ_ONLY).length + Object.keys(VIEW_ONLY).length + Object.keys(ACTS).length,
    'a tool stands in more than one list');
  for (const [n, why] of Object.entries(REASONS)) assert.ok(why.length >= 20, `${n}: the reason is too thin to decide on`);
});

test('every tool has annotations, with readOnlyHint and destructiveHint as plain booleans', () => {
  assert.equal(names.length, 51, 'the plan counts 51 tools; if this changed on purpose, change the count and the lists together');
  for (const t of TOOLS) {
    assert.ok(t.annotations && typeof t.annotations === 'object' && !Array.isArray(t.annotations), `${t.name}: annotations missing`);
    assert.equal(typeof t.annotations.readOnlyHint, 'boolean', `${t.name}: readOnlyHint missing or not a boolean`);
    assert.equal(typeof t.annotations.destructiveHint, 'boolean', `${t.name}: destructiveHint missing or not a boolean`);
    const kendte = new Set(['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint', 'title']);
    for (const k of Object.keys(t.annotations)) assert.ok(kendte.has(k), `${t.name}: "${k}" is not an MCP tool annotation`);
  }
});

test('the hand-written lists cover exactly the tools in tools.js - no tool missing, none left over', () => {
  assert.deepEqual([...names].sort(), [...KIND.keys()].sort(),
    'a tool in tools.js is in no list (add it with its reason), or a list names a tool that no longer exists');
});

test('readOnlyHint is true for exactly the tools on the hand-written read-only list', () => {
  const iKoden = TOOLS.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name).sort();
  assert.deepEqual(iKoden, Object.keys(READ_ONLY).sort());
});

test('each tool carries the hints its list says', () => {
  for (const t of TOOLS) {
    const forventet = KIND.get(t.name);
    assert.ok(forventet, `${t.name}: in no list`);
    assert.equal(t.annotations?.readOnlyHint, forventet.readOnlyHint, `${t.name}: readOnlyHint (${REASONS[t.name]})`);
    assert.equal(t.annotations?.destructiveHint, forventet.destructiveHint, `${t.name}: destructiveHint (${REASONS[t.name]})`);
  }
});

// Collector's call on Codex's round 2 (1.36.1): the five read tools below keep readOnlyHint: true although their handlers can reach getSessionTab
// (extension/background.js), which opens an inactive about:blank in the agent's own tab group when the session has no tab. A "can change"
// hint would ask the user at every read call; the placeholder sends nothing and changes no page. The reason has to stay written in tools.js.
test('the six read tools stay read-only on purpose, and tools.js says why', () => {
  for (const n of ['browser_get_page_content', 'browser_snapshot', 'browser_wait', 'browser_wait_for_network', 'browser_network', 'browser_list_frames']) {
    assert.deepEqual(hints(TOOLS.find((x) => x.name === n)?.annotations), { readOnlyHint: true, destructiveHint: false }, n);
  }
  const src = readFileSync(join(mcpDir, 'tools.js'), 'utf8');
  assert.match(src, /readOnlyHint: true on get_page_content, snapshot, wait, wait_for_network, network and list_frames is deliberate/);
  assert.match(src, /opens one inactive about:blank in the agent's own group \(nothing is sent or changed\)/);
  assert.equal(src.split('// readOnlyHint: true is deliberate, see the note at the top of this file.').length - 1, 6, 'each of the six carries the pointer');
});

// Codex's review of 7.7b (fund/6-1361-gennemgang-codex.md) did not approve these four: a screenshot with `path` writes a file,
// console_logs swaps the page's console functions, and get_cookies and get_local_storage hand out sessions and tokens - a client
// must be able to ask before each. If one of them turns read-only again, this test names it.
test('screenshot, console_logs, get_cookies and get_local_storage are never read-only', () => {
  const vent = {
    browser_screenshot: { readOnlyHint: false, destructiveHint: true },
    browser_console_logs: { readOnlyHint: false, destructiveHint: false },
    browser_get_cookies: { readOnlyHint: false, destructiveHint: false },
    browser_get_local_storage: { readOnlyHint: false, destructiveHint: false },
  };
  for (const [navn, hint] of Object.entries(vent)) {
    const t = TOOLS.find((x) => x.name === navn);
    assert.ok(t, `${navn} is not a tool any more`);
    assert.equal(t.annotations?.readOnlyHint, false, `${navn} is read-only again`);
    assert.deepEqual(hints(t.annotations), hint, `${navn}: the hints are not the reviewed ones`);
    assert.ok(!Object.keys(READ_ONLY).includes(navn), `${navn} stands on the read-only list`);
  }
});

test('no tool is both read-only and destructive', () => {
  for (const t of TOOLS) {
    assert.ok(!(t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === true), `${t.name} claims both`);
  }
});

test('a tool whose purpose is to write a file, or that needs a path to write to, is never read-only', () => {
  for (const t of TOOLS) {
    const skriver = (t.inputSchema.required || []).includes('path') && 'overwrite' in t.inputSchema.properties;
    if (skriver) assert.equal(t.annotations?.readOnlyHint, false, `${t.name} requires a path to write and says it only reads`);
  }
});

test('index.js hands TOOLS to the client unchanged (the hints reach it)', () => {
  const src = readFileSync(join(mcpDir, 'index.js'), 'utf8');
  assert.match(src, /setRequestHandler\(ListToolsRequestSchema, async \(\) => \(\{\s*tools: TOOLS,\s*\}\)\)/,
    'the tools/list handler does not return TOOLS as it is');
});

test('a real server answers tools/list with the same annotations on all tools', async () => {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-annotations-')));
  const barn = spawn(process.execPath, [join(mcpDir, 'index.js')], {
    cwd: hjem, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '' },
  });
  let log = '';
  barn.stderr.on('data', (d) => { log += d; });
  try {
    const svar = await new Promise((ok, fejl) => {
      const ur = setTimeout(() => fejl(new Error(`no answer to tools/list within 30 s; server log:\n${log}`)), 30000);
      barn.on('exit', (kode, signal) => { clearTimeout(ur); fejl(new Error(`the server ended (${signal || kode}) before it answered; log:\n${log}`)); });
      barn.on('error', (e) => { clearTimeout(ur); fejl(e); });
      let buf = '';
      barn.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const linje = buf.slice(0, i); buf = buf.slice(i + 1);
          let m; try { m = JSON.parse(linje); } catch { continue; }
          if (m.id === 2) { clearTimeout(ur); ok(m); }
        }
      });
      const send = (o) => barn.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'annotations-test', version: '0' } } });
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/list', params: {} });
    });
    assert.ok(!svar.error, JSON.stringify(svar.error));
    const paaTraaden = svar.result.tools;
    assert.equal(paaTraaden.length, TOOLS.length, 'the server lists another number of tools than tools.js holds');
    for (const t of TOOLS) {
      const set = paaTraaden.find((x) => x.name === t.name);
      assert.ok(set, `${t.name}: the server does not list it`);
      assert.deepEqual(set.annotations, t.annotations, `${t.name}: the annotations do not reach the client as written`);
      assert.ok(set.annotations, `${t.name}: no annotations on the wire`);
    }
  } finally {
    barn.removeAllListeners('exit');
    barn.kill('SIGKILL');
    if (/\/bmcp-annotations-[A-Za-z0-9]+$/.test(hjem)) rmSync(hjem, { recursive: true, force: true });
  }
});
