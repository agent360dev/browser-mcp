import './felter-10-9-kopier.mjs';
/**
 * The tool definitions stay light, and tightening them never costs an interface or a safety rule (plan 8.4 (b)).
 *
 * Why: the definitions of all tools go to the client on every turn. npm 1.35.0 sent 81,978 characters of them (about 20,500
 * tokens); with the annotations from 7.7 the list stood at 87,154, and the three largest tools (browser_batch,
 * browser_network, browser_navigate) alone held 14,488. This test holds three things:
 *
 *   1. the total (JSON.stringify of the whole list, the form index.js hands to the client) is under what 1.35.0 sent, and
 *      scripts/tael-vaerktoejer.mjs counts it the same way, also on a loose copy of tools.js and also on the wire;
 *   2. every tool has the same parameters, types, required lists and enum values as in 3ce8043d (the commit the
 *      tightening started from) - SNAPSHOT below, one line per tool, written by walking the old file;
 *   3. a list of safety words taken from the descriptions of 3ce8043d (what the agent is told about passwords, asking the
 *      user, unsaved work, redaction, file access, the working directory, the banned batch steps ...) still stands in the
 *      SAME tool, in its description or in a parameter text.
 *
 * Adding or changing a parameter on purpose means changing SNAPSHOT in the same commit, with the reason.
 *
 * SV_MCP_DIR points the test at another copy of mcp-server/ (used to show the test red against the old file); it is not set in
 * normal runs. The wire test always starts this copy's own server.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, copyFileSync, writeFileSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpDir = process.env.SV_MCP_DIR ? resolve(process.env.SV_MCP_DIR) : join(rod, 'mcp-server');
const toolsFile = join(mcpDir, 'tools.js');
const { TOOLS } = await import(pathToFileURL(toolsFile).href);
const SCRIPT = join(rod, 'scripts', 'tael-vaerktoejer.mjs');

// What npm 1.35.0 sent on tools/list: 47 tools, no annotations.
const MAX = 81978;
// The three largest tools in 3ce8043d, in characters of JSON.
const BEFORE = { browser_batch: 5558, browser_network: 4527, browser_navigate: 4403 };

// Without annotations.title, as scripts/tael-vaerktoejer.mjs counts: the title is shown to the user (policy 5E), not given to the model.
const counted = (t) => { const { title, ...hints } = t.annotations; return { ...t, annotations: hints }; };
const size = (list) => JSON.stringify(list.map(counted)).length;
const total = () => size(TOOLS);
const byName = (n) => TOOLS.find((t) => t.name === n);

// ---------------------------------------------------------------- 1. the size

test('the definitions of all tools are under the 81,978 characters npm 1.35.0 sent', () => {
  assert.ok(total() < MAX, `${total()} characters is not under ${MAX}`);
});

test('the three tools that were largest in 3ce8043d are each smaller than they were', () => {
  for (const [name, before] of Object.entries(BEFORE)) {
    const now = JSON.stringify(counted(byName(name))).length;
    assert.ok(now < before, `${name}: ${now} characters, was ${before}`);
  }
});

const kor = (args, opts = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 60000, ...opts });

test('the counting script exits 2 on a file it cannot load, says why, and leaves no copy behind', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bmcp-tael-'));
  try {
    const daarlig = join(dir, 'tools.js');
    writeFileSync(daarlig, 'export const TOOLS = [;\n');
    const r = kor([daarlig], { env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /could not load/);
    assert.deepEqual(readdirSync(dir), ['tools.js'], 'the copy it loaded is still there');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scripts/tael-vaerktoejer.mjs prints the same total as JSON.stringify of the list, and the five largest tools', () => {
  const r = kor([toolsFile]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${TOOLS.length} tools, ${total()} characters of definitions`, 'm'));
  const efter = r.stdout.split('largest:\n')[1] || '';
  const linjer = efter.split('\n').filter((l) => /^ {2}browser_\w+: \d+$/.test(l));
  assert.equal(linjer.length, 5, r.stdout);
  const stoerst = TOOLS.map((t) => [t.name, JSON.stringify(counted(t)).length]).sort((a, b) => b[1] - a[1]).slice(0, 5);
  assert.deepEqual(linjer.map((l) => l.trim()), stoerst.map(([n, c]) => `${n}: ${c}`));
});

test('the script exits 1 over --max and 0 at or under it', () => {
  assert.equal(kor([toolsFile, '--max', String(MAX - 1)]).status, total() <= MAX - 1 ? 0 : 1);
  assert.equal(kor([toolsFile, '--max', String(total())]).status, 0, 'a total equal to --max is not over it');
  const over = kor([toolsFile, '--max', String(total() - 1)]);
  assert.equal(over.status, 1);
  assert.match(over.stderr, /over --max/);
  assert.equal(kor([toolsFile, '--max', String(MAX)]).status, 0, 'the plan test: under 81,978 with the annotations');
});

test('--alle-annoteret exits 1 when a tool has no annotations, and names it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bmcp-tael-'));
  try {
    const kilde = readFileSync(toolsFile, 'utf8');
    const linje = kilde.match(/ {4}annotations: \{ title: '[^'\n]*', readOnlyHint: true, destructiveHint: false \},\n/)?.[0];
    assert.ok(linje, 'the fixture assumes one tool carries an annotations line with these hints');
    const uden = join(dir, 'tools.mjs');
    writeFileSync(uden, kilde.replace(linje, ''));
    const r = kor([uden, '--alle-annoteret']);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /lack annotations: browser_/);
    assert.equal(kor([toolsFile, '--alle-annoteret']).status, 0, 'the real file has them all');
    const bool = join(dir, 'bool.mjs');
    const udenHint = kilde.replace('readOnlyHint: false, destructiveHint: true },', 'readOnlyHint: false },');
    assert.notEqual(udenHint, kilde, 'the fixture found no destructiveHint to remove');
    writeFileSync(bool, udenHint);
    assert.equal(kor([bool, '--alle-annoteret']).status, 1, 'a missing destructiveHint is a missing annotation');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the script works on a loose tools.js with nothing of the repo beside it (the plan test downloads one)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bmcp-tael-'));
  try {
    const los = join(dir, 'tools.js');
    copyFileSync(toolsFile, los);
    // The script itself is run from another directory, so no package.json of the repo can tell Node "type: module".
    const r = kor([los, '--max', String(MAX), '--alle-annoteret'], { cwd: dir });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, new RegExp(`${total()} characters of definitions`));
    assert.match(r.stdout, /all \d+ tools carry annotations/);
    assert.equal(readFileSync(toolsFile, 'utf8'), readFileSync(los, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the script answers 2, not a green 0, for a missing file, no file, a bad --max and a file with no TOOLS', () => {
  assert.equal(kor([join(tmpdir(), 'bmcp-no-such-tools.js')]).status, 2);
  assert.equal(kor([]).status, 2);
  assert.equal(kor([toolsFile, '--max', 'many']).status, 2);
  assert.equal(kor([toolsFile, '--max']).status, 2);
  const dir = mkdtempSync(join(tmpdir(), 'bmcp-tael-'));
  try {
    const tom = join(dir, 'tools.js');
    writeFileSync(tom, 'export const ANDET = [];\n');
    assert.equal(kor([tom]).status, 2);
    const syntaks = join(dir, 'syntaks.js');
    writeFileSync(syntaks, 'export const TOOLS = [ {\n');
    assert.equal(kor([syntaks]).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a real server sends exactly as many characters on tools/list as the script counts', async () => {
  const { TOOLS: egne } = await import(pathToFileURL(join(rod, 'mcp-server', 'tools.js')).href);
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-stoerrelse-')));
  const barn = spawn(process.execPath, [join(rod, 'mcp-server', 'index.js')], {
    cwd: hjem, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '' },
  });
  let log = '';
  barn.stderr.on('data', (d) => { log += d; });
  try {
    const svar = await new Promise((ok, fejl) => {
      const ur = setTimeout(() => fejl(new Error(`no answer to tools/list within 60 s; server log:\n${log}`)), 60000);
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
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stoerrelse-test', version: '0' } } });
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/list', params: {} });
    });
    assert.ok(!svar.error, JSON.stringify(svar.error));
    assert.equal(JSON.stringify(svar.result.tools).length, JSON.stringify(egne).length,
      'the list on the wire is not the list the script counts');
    const r = kor([join(rod, 'mcp-server', 'tools.js')]);
    assert.match(r.stdout, new RegExp(`${size(svar.result.tools)} characters of definitions`));
  } finally {
    barn.removeAllListeners('exit');
    barn.kill('SIGKILL');
    if (/\/bmcp-stoerrelse-[A-Za-z0-9]+$/.test(hjem)) rmSync(hjem, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- 2. the interface

// One line per tool: every parameter at any depth with its type, every required list, every enum (values sorted).
// P = parameter, E = enum, R = required list ("." is the tool's own top level), I = type of the items of an array.
function graenseflade(schema, sti, ud) {
  if (!schema || typeof schema !== 'object') return;
  if (Array.isArray(schema.required) && schema.required.length) ud.push(`R ${sti || '.'}=${[...schema.required].sort().join(',')}`);
  for (const [navn, def] of Object.entries(schema.properties || {})) {
    const p = sti ? `${sti}.${navn}` : navn;
    ud.push(`P ${p}:${def.type}`);
    if (Array.isArray(def.enum)) ud.push(`E ${p}=${def.enum.map(String).sort().join(',')}`);
    if (def.items) {
      if (Array.isArray(def.items.enum)) ud.push(`E ${p}[]=${def.items.enum.map(String).sort().join(',')}`);
      if (def.items.type) ud.push(`I ${p}[]:${def.items.type}`);
      graenseflade(def.items, `${p}[]`, ud);
    }
    graenseflade(def, p, ud);
  }
}
const linjeFor = (t) => { const ud = []; graenseflade(t.inputSchema, '', ud); return ud.sort().join(' | '); };

// Written from the old file (git show 3ce8043d:mcp-server/tools.js) with the function above.
// 10.9: tab_id is an integer; upload and cookies accept their documented alternatives.
// anyOf, minItems and nonblank text are checked by felter-10-9.test.mjs.
const SNAPSHOT = {
  browser_navigate: "P eget_vindue:boolean | P fokuser:boolean | P leave_page:boolean | P new_tab:boolean | P partition:string | P url:string | P vindue_bredde:number | P vindue_hoejde:number | P vindue_x:number | P vindue_y:number | R .=url",
  browser_get_page_content: "E format=html,text | P format:string | P max_chars:number | P partition:string | P selector:string",
  // 2.5a: the map of the page. Two parameters: the part of the page to map (a CSS selector) and the partition every tool has.
  browser_snapshot: "P partition:string | P selector:string",
  browser_extract_list: "P container:string | P max_rows:number | P partition:string | P scroll_step:number | P selector:string | P stable_rounds:number | P wait_ms:number | R .=selector",
  browser_screenshot: "P bring_to_front:boolean | P overwrite:boolean | P partition:string | P path:string",
  browser_execute_script: "P code:string | P partition:string | R .=code",
  browser_double_click: "P partition:string | P selector:string | R .=selector",
  browser_right_click: "P partition:string | P selector:string | R .=selector",
  browser_click_xy: "P partition:string | P x:number | P y:number | R .=x,y",
  browser_reattach_debugger: "P partition:string",
  browser_click: "P partition:string | P selector:string | R .=selector",
  browser_fill: "P partition:string | P selector:string | P value:string | R .=selector,value",
  browser_fill_secret: "P partition:string | P reason:string | P selector:string | R .=reason,selector",
  browser_secret_to_keychain: "P account:string | P partition:string | P selector:string | P service:string | R .=account,selector,service",
  browser_press_key: "P alt:boolean | P code:string | P ctrl:boolean | P key:string | P meta:boolean | P partition:string | P shift:boolean | R .=key",
  browser_scroll: "P partition:string | P selector:string | P x:number | P y:number",
  browser_wait: "E state=attached,visible | P partition:string | P selector:string | P state:string | P timeout:number | R .=selector",
  browser_hover: "P duration:number | P partition:string | P selector:string | R .=selector",
  browser_select_option: "P option:string | P partition:string | P selector:string | P wait:number | R .=option,selector",
  browser_dismiss_overlays: "E scope=aggressive,non_critical | P max_passes:number | P partition:string | P scope:string",
  browser_set_combobox: "I values[]:string | P multi:boolean | P partition:string | P query_chars:number | P selector:string | P value:string | P values:array | P wait_ms:number | R .=selector",
  browser_drop_file: "I files[]:string | P file:string | P files:array | P partition:string | P selector:string | R .=selector",
  browser_set_date: "P date:string | P partition:string | P selector:string | P skip_picker:boolean | R .=date,selector",
  browser_handle_dialog: "E action=accept,dismiss | P action:string | P leave_page:boolean | P partition:string | P text:string | P timeout:number | P wait:boolean",
  browser_wait_for_network: "P partition:string | P timeout:number | P url_pattern:string",
  browser_network: "E action=read,start,stop | I include_body[]:number | P action:string | P include_body:array | P include_headers:boolean | P limit:number | P method:string | P partition:string | P resource_type:string | P since_id:number | P status:string | P tab_id:integer | P url_contains:string | R .=action",
  browser_emulate: "E color_scheme=dark,light | E preset=desktop,phone,tablet | P color_scheme:string | P device_scale_factor:number | P height:number | P mobile:boolean | P partition:string | P preset:string | P reset:boolean | P touch:boolean | P user_agent:string | P width:number",
  browser_pdf: "E format=A3,A4,Legal,Letter | P format:string | P landscape:boolean | P overwrite:boolean | P page_ranges:string | P partition:string | P path:string | P prefer_css_page_size:boolean | P print_background:boolean | P scale:number | R .=path",
  browser_recording: "E action=start,status,stop | E mode=frames,video | P action:string | P max_duration_s:number | P max_fps:number | P max_width:number | P mode:string | P overwrite:boolean | P partition:string | P path:string | R .=action",
  // 2.5c: download a file the page offers. One of selector or url, a path, and the two switches every file writer has.
  browser_download: "P overwrite:boolean | P partition:string | P path:string | P selector:string | P timeout_ms:number | P url:string | R .=path",
  browser_fetch: "P body:string | P headers:object | P method:string | P partition:string | P url:string | R .=url",
  browser_list_tabs: "P partition:string",
  browser_get_cookies: "P domain:string | P partition:string | R .=domain",
  browser_get_local_storage: "P key:string | P partition:string",
  browser_set_cookies: "E cookies[].sameSite=lax,no_restriction,strict | E sameSite=lax,no_restriction,strict | I cookies[]:object | P cookies:array | P cookies[].domain:string | P cookies[].httpOnly:boolean | P cookies[].name:string | P cookies[].path:string | P cookies[].sameSite:string | P cookies[].secure:boolean | P cookies[].url:string | P cookies[].value:string | P domain:string | P httpOnly:boolean | P name:string | P partition:string | P path:string | P sameSite:string | P secure:boolean | P url:string | P value:string | R cookies[]=name,value",
  browser_set_local_storage: "P key:string | P partition:string | P value:string | R .=key,value",
  browser_console_logs: "P count:number | P partition:string",
  browser_ask_user: "E fields[].type=email,number,password,text | I fields[]:object | P fields:array | P fields[].label:string | P fields[].name:string | P fields[].type:string | P message:string | P partition:string | P timeout:number | P title:string | R .=message | R fields[]=label,name",
  browser_list_frames: "P partition:string",
  browser_select_frame: "P code:string | P frame_index:number | P partition:string | R .=frame_index",
  browser_get_new_tab: "P partition:string | P tab_id:integer | P wait_ms:number",
  browser_switch_tab: "P bring_to_front:boolean | P partition:string | P tab_id:integer | R .=tab_id",
  browser_close_tab: "P partition:string | P tab_id:integer | R .=tab_id",
  browser_set_group_label: "E color=blue,cyan,green,grey,orange,pink,purple,red,yellow | P color:string | P label:string | P partition:string | R .=label",
  browser_upload_file: "I files[]:string | P file:string | P file_path:string | P files:array | P partition:string | P selector:string",
  browser_extract_token: "P partition:string | P provider:string | R .=provider",
  browser_solve_captcha: "E action=ask_human,click_checkbox,click_grid,detect | E grid=3,4 | I cells[]:integer | P action:string | P cells:array | P grid:number | P partition:string",
  browser_about: "E intent=bug,info,use_case,wish | P body:string | P intent:string | P title:string",
  browser_provide_feedback: "E kind=blocked,broken,missing,use_case,wish | P attempted:string | P kind:string | P tool:string | P url:string | P what_happened:string | P worked:string | R .=what_happened",
  browser_partition: "E action=close,new | P action:string | P label:string | P partition:string | P profile:string | R .=action",
  browser_batch: "I steps[]:object | P budget_ms:number | P partition:string | P steps:array | P steps[].args:object | P steps[].tool:string | R .=steps | R steps[]=tool",
};

test('the same 47 tools plus browser_snapshot, browser_fill_secret, browser_secret_to_keychain and browser_download (1.37), in the same order, as in 3ce8043d', () => {
  assert.deepEqual(TOOLS.map((t) => t.name), Object.keys(SNAPSHOT));
});

test('every tool keeps every parameter, type, required field and enum value it had in 3ce8043d - and gains none', () => {
  for (const t of TOOLS) {
    assert.equal(typeof SNAPSHOT[t.name], 'string', `${t.name} is not in the snapshot`);
    const nu = linjeFor(t).split(' | ');
    const foer = SNAPSHOT[t.name].split(' | ');
    const vaek = foer.filter((x) => !nu.includes(x));
    const nye = nu.filter((x) => !foer.includes(x));
    assert.deepEqual(vaek, [], `${t.name}: gone since 3ce8043d`);
    assert.deepEqual(nye, [], `${t.name}: new since 3ce8043d - if on purpose, change SNAPSHOT with the reason`);
  }
});

// ---------------------------------------------------------------- 3. the safety words

// The text the agent reads about one tool: its description and every parameter text, at any depth.
function tekst(t) {
  const ud = [t.description];
  const gaa = (s) => {
    if (!s || typeof s !== 'object') return;
    if (typeof s.description === 'string') ud.push(s.description);
    for (const d of Object.values(s.properties || {})) gaa(d);
    if (s.items) gaa(s.items);
  };
  gaa(t.inputSchema);
  return ud.join('\n');
}

// Each phrase stood in that tool's text in 3ce8043d (the test is green against that file too). What each one protects:
const SIKKERHED = {
  browser_ask_user: ['ask only for secrets that belong to the page the tab is on', 'can see the keystrokes', 'The page cannot read the field values'],
  browser_navigate: ['ask the user (browser_ask_user)', 'beforeunload-blocked', 'may hold unsaved work', 'leave_page:true',
    'Only after the user has agreed (browser_ask_user)', 'focus is exclusive', 'Use that only on a machine nobody is typing on',
    'unmeasured in desktop Chrome', 'new_tab: true'],
  browser_handle_dialog: ['ask the user first (browser_ask_user)', 'Delete this item?', 'leave_page', 'loses anything unsaved on it',
    'Ask the user first.', 'extension-too-old-for-leave-page', 'leave-page-required', 'action-required', 'dialog-being-answered', 'nothing was armed',
    'An extension older than 1.37.0 accepts a confirm without action, so the server sends it no call without action (error action-required, sent: false).',
    'An extension older than 1.33.0 (its store update can lag a release) does not enforce leave_page when accepting dialogs, so the server does not send it an accept without leave_page: true (error extension-too-old-for-leave-page); an arming it is sent is capped at 30 s but survives a page or tab change.',
    'With extension 1.33.0 or newer, an arming is dropped when a new document loads or becomes active in the tab (a reload or a prerendered page too; not an address change within the page) or the session moves to another tab.'],
  browser_execute_script: ['MAY have run', 'it is not repeated', 'only if it is safe to run twice', 'dialog-open'],
  browser_select_frame: ['MAY have run', 'only if it is safe to run twice', 'frame-not-reachable'],
  browser_network: ['REDACTED', 'Request bodies are not captured', 'a secret under another name is not caught',
    'read a body before you paste it anywhere public', 'not a wall', 'a value given for a secret-named field', 'Authorization, Cookie, Set-Cookie',
    'be a passphrase', 'at most 2 tabs', 'Needs extension 1.35 or newer.'],
  browser_wait_for_network: ['REDACTED', 'a binary body or one over 400,000 characters is not shown'],
  browser_batch: ['Not allowed as steps: browser_ask_user, browser_solve_captcha, browser_batch, browser_provide_feedback, browser_about, browser_partition, browser_extract_token, browser_recording, browser_fill_secret, browser_secret_to_keychain, and browser_handle_dialog with wait: true',
    'checked BEFORE anything runs', 'nothing is sent to the browser (sent: false)', 'at most 25 steps and at most 2 screenshots', 'lane-busy',
    'do not resend them', 'Stop all agents', 'file path rules', 'only reading steps still run', 'partition goes at the top level of browser_batch only',
    'are replaced by a marker',
    'Needs the Browser MCP extension 1.35 or newer; with an older one the answer is batch-not-supported (sent: false) and nothing runs.'],
  browser_recording: ['password fields show as dots', 'is in the video, as in a screenshot', 'user\'s own tabs are never recorded', 'only that tab',
    'Stop all agents', 'unless overwrite is true', 'inside the working directory', 'anything that can read the working folder', 'Chrome shows a notification',
    'extension-too-old-for-recording (update the extension)'],
  browser_partition: ['and never another one', 'Nothing is sent to the default partition instead', 'partition-limit', 'profile-not-connected',
    'profile-not-chosen', 'partition-closed', 'partition-not-found', 'The default partition cannot be closed', 'no partition is created'],
  browser_upload_file: ['Allow access to file URLs', 'whether to turn it on is the user\'s call', 'file-access-off', 'symlinks and hardlinks that point outside it are refused', 'cleared_by_page'],
  browser_drop_file: ['Allow access to file URLs', 'whether to turn it on is the user\'s call', 'file-access-off', 'symlinks and hardlinks that point outside it are refused', 'cleared_by_page',
    'Other file inputs on the page do not get the file', 'other_file_inputs'],
  browser_pdf: ['inside the working directory', 'overwrite is true', 'something that is not a regular file is never written to', 'begins and ends as a PDF', 'Needs extension 1.35 or newer.'],
  browser_screenshot: ['only after the user agreed (browser_ask_user)', 'window-covered', 'inside the working directory', 'unless overwrite is true'],
  browser_switch_tab: ['only after the user agreed (browser_ask_user)'],
  browser_fetch: ['Your browser cookies are not sent'],
  browser_get_cookies: ['cookies for sites the session is not working on are refused'],
  browser_extract_token: ['reads nothing itself', 'Unknown provider'],
  browser_solve_captcha: ['returns no image', 'browser_ask_user'],
  browser_provide_feedback: ['It uploads nothing', 'replaced with [email] and [number]'],
  browser_dismiss_overlays: ['preserves user data'],
  browser_close_tab: ['Only tabs owned by the current session can be closed'],
  browser_emulate: ['never the user\'s tabs', 'until the user stops all agents', 'Needs extension 1.35 or newer.'],
  browser_click: ['"covered"', 'maybe_landed', 'answer it with browser_handle_dialog', 'do not answer it again'],
  browser_double_click: ['"covered"', 'maybe_landed'],
  browser_right_click: ['"covered"', 'maybe_landed'],
  browser_hover: ['"covered"', 'maybe_landed'],
  browser_fill: ['"covered"'],
  browser_fill_secret: ['never the value', 'tab-locked-for-secret', 'Needs extension 1.37 or newer.'],
  // 2.5a: the map reads the page but never a secret: a password, code or card field gives no value, and a locked tab gives nothing.
  browser_snapshot: ['resolves to that element (checked in the page)', 'href (no query or fragment)', 'has sensitive: true and its value is not read', 'tab-locked-for-secret', 'Needs extension 1.37 or newer.'],
  // 9.5: the sentence the tool promises, word for word (design section 2), and the rules that keep a value from the agent and from a keychain item that is not ours.
  browser_secret_to_keychain: ['Keeps the value out of this conversation and out of Browser MCP\'s answers and logs. It does not stop an agent that wants the value: it stays on the page until you leave it, and any program running as you, a terminal agent included, can read the keychain item.',
    'tab-locked-for-secret', 'exists-not-ours', 'unsupported-platform', 'Browser MCP did not create is never replaced', 'Needs extension 1.37 or newer.'],
  // 2.5c: the file is never in the answer, never half-written at path, and never replaces another file unless asked; the one case it cannot read is said.
  browser_download: ['exactly one of selector or url', 'inside the working directory', 'only when it arrived whole', 'only with overwrite: true', 'never the file', 'like Save link as', 'whatever its type', 'a click that opens a page ends in no-download', 'download-new-tab', 'Needs extension 1.37 or newer.'],
  browser_select_option: ['"covered"', 'maybe_landed'],
  browser_press_key: ['Paste inserts the user\'s real clipboard into the page', 'copy and cut replace what is on it', 'press Enter only when that is what you want'],
  browser_set_group_label: ['reserved-label', 'Needs extension 1.35 or newer.'],
  browser_list_tabs: ['Tabs of other sessions are not included'],
  browser_get_new_tab: ['are never returned',
    'Waiting, earlier_new_tabs, tab_id and the since-your-last-input rule need extension 1.35 or newer; an older extension answers at once with the most recent new tab, or not-ours.'],
  browser_wait: ['With a Chrome extension older than 1.33 (the Chrome Web Store may still serve one) visibility is not checked',
    'with an extension older than 1.33: until it exists, see visible in the answer'],
};

test('every safety word of 3ce8043d still stands in the same tool', () => {
  let n = 0;
  for (const [navn, ord] of Object.entries(SIKKERHED)) {
    const t = byName(navn);
    assert.ok(t, `${navn} is not a tool any more`);
    const hele = tekst(t);
    for (const o of ord) {
      n += 1;
      assert.ok(hele.includes(o), `${navn}: the text no longer says «${o}»`);
    }
  }
  assert.ok(n >= 120, `only ${n} safety words are held - the list was thinned`);
});

// The sentences that say which extension a tool needs ("Needs extension 1.35 or newer.", "extension older than 1.33", the code
// extension-too-old-for-recording) are read by plan part 8.3 to list the tools that need a newer extension: they stay word for
// word (the phrases above), and each tool keeps as many of them as it had in 3ce8043d.
const VERSION_GATES = { browser_wait: 2, browser_handle_dialog: 4, browser_network: 1, browser_emulate: 1, browser_pdf: 1,
  browser_recording: 1, browser_get_new_tab: 1, browser_set_group_label: 1, browser_batch: 1, browser_fill_secret: 1, browser_secret_to_keychain: 1, browser_snapshot: 1,
  browser_download: 1 };

test('every tool keeps its version-gate sentences: no more, no fewer than in 3ce8043d', () => {
  for (const t of TOOLS) {
    const n = (tekst(t).match(/or newer|older than 1\.\d+|extension-too-old-for-[a-z-]+/g) || []).length;
    assert.equal(n, VERSION_GATES[t.name] || 0, `${t.name}: its «Needs … extension 1.N or newer» sentences changed in number`);
  }
});

test('every tool that takes a partition says that an unknown or closed id is an error, never the default', () => {
  // browser_partition has a `partition` parameter of its own (the id to close), with its own text.
  const med = TOOLS.filter((t) => t.inputSchema.properties.partition && t.name !== 'browser_partition');
  assert.equal(med.length, 48, 'every tool that reaches the browser takes partition (all but about, provide_feedback and partition itself)');
  for (const t of med) {
    const p = t.inputSchema.properties.partition;
    assert.match(p.description, /unknown or closed id is an error, never the default/, t.name);
    assert.match(p.description, /browser_partition/, t.name);
  }
});
