import './felter-10-9-kopier.mjs';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { TOOLS } from '../mcp-server/tools.js';
import { valider } from '../mcp-server/batch.js';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { server } from './felter-10-9-hjaelp.mjs';

const require = createRequire(new URL('../mcp-server/package.json', import.meta.url));
const Ajv = require('ajv');
const ajv = new Ajv({ strict: false, allErrors: true });
const schema = name => TOOLS.find(t => t.name === 'browser_' + name).inputSchema;
const helpers = { frist: () => 1, stiTjek: () => null };

// One valid and one invalid argument object for every published tool. These are
// schema/dispatch tests; they do not fill secrets, save keys, or contact the web.
export const examples = {
  navigate: [{ url: 'https://example.test/' }, { url: 'https://example.test/', new_tab: 'yes' }, 'new_tab'],
  get_page_content: [{ format: 'text' }, { max_chars: 'many' }, 'max_chars'],
  snapshot: [{}, { selector: 7 }, 'selector'],
  extract_list: [{ selector: '.row' }, { selector: '.row', max_rows: 'many' }, 'max_rows'],
  screenshot: [{}, { overwrite: 'yes' }, 'overwrite'],
  execute_script: [{ code: '1 + 1' }, { code: 7 }, 'code'],
  double_click: [{ selector: '#a' }, { selector: 7 }, 'selector'],
  right_click: [{ selector: '#a' }, { selector: 7 }, 'selector'],
  click_xy: [{ x: 1, y: 2 }, { x: '1', y: 2 }, 'x'],
  reattach_debugger: [{}, { partition: 7 }, 'partition'],
  click: [{ selector: '#a' }, { selector: 7 }, 'selector'],
  fill: [{ selector: '#a', value: '' }, { selector: '#a', value: null }, 'value'],
  fill_secret: [{ selector: '#a', reason: 'Sign in' }, { selector: '#a', reason: 7 }, 'reason'],
  secret_to_keychain: [{ selector: '#a', service: 'test', account: 'test' }, { selector: '#a', service: 7, account: 'test' }, 'service'],
  press_key: [{ key: 'Enter' }, { key: 'Enter', ctrl: 'yes' }, 'ctrl'],
  scroll: [{ y: -50 }, { y: '50' }, 'y'],
  wait: [{ selector: '#a' }, { selector: 7 }, 'selector'],
  hover: [{ selector: '#a' }, { duration: 'long', selector: '#a' }, 'duration'],
  select_option: [{ selector: '#a', option: '' }, { selector: '#a', option: 7 }, 'option'],
  dismiss_overlays: [{}, { max_passes: 'many' }, 'max_passes'],
  set_combobox: [{ selector: '#a', value: 'A' }, { selector: '#a', value: 'A', values: 'A' }, 'values'],
  drop_file: [{ selector: '#a', file: '/tmp/test.txt' }, { selector: '#a', files: [7] }, 'files'],
  set_date: [{ selector: '#a', date: '2026-12-26' }, { selector: '#a', date: 7 }, 'date'],
  handle_dialog: [{ action: 'dismiss' }, { action: 'maybe' }, 'action'],
  wait_for_network: [{}, { timeout: 'long' }, 'timeout'],
  network: [{ action: 'read' }, { action: 'read', limit: 'many' }, 'limit'],
  emulate: [{}, { user_agent: 7 }, 'user_agent'],
  pdf: [{ path: 'test.pdf' }, { path: 7 }, 'path'],
  recording: [{ action: 'status' }, { action: 'invalid' }, 'action'],
  download: [{ path: 'test.txt', url: 'https://example.test/file' }, { path: 7, url: 'https://example.test/file' }, 'path'],
  fetch: [{ url: 'https://example.test/' }, { url: 7 }, 'url'],
  list_tabs: [{}, { partition: 7 }, 'partition'],
  get_cookies: [{ domain: 'example.test' }, { domain: 7 }, 'domain'],
  get_local_storage: [{}, { key: 7 }, 'key'],
  set_cookies: [{ cookies: [{ name: 'a', value: '', domain: 'example.test' }] }, { name: 7, value: '' }, 'name'],
  set_local_storage: [{ key: '', value: '' }, { key: 'a' }, 'value'],
  console_logs: [{ count: 1 }, { count: 'one' }, 'count'],
  ask_user: [{ message: 'Continue?', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] }, { message: 'Continue?', fields: 'otp' }, 'fields'],
  list_frames: [{}, { partition: 7 }, 'partition'],
  select_frame: [{ frame_index: 0 }, { frame_index: 'zero' }, 'frame_index'],
  get_new_tab: [{}, { wait_ms: 'long' }, 'wait_ms'],
  switch_tab: [{ tab_id: 5 }, { tab_id: 5.5 }, 'tab_id'],
  close_tab: [{ tab_id: 5 }, { tab_id: 5.5 }, 'tab_id'],
  set_group_label: [{ label: '' }, { label: 7 }, 'label'],
  upload_file: [{ file: '/tmp/test.txt' }, { files: [7] }, 'files'],
  extract_token: [{ provider: 'stripe' }, { provider: 7 }, 'provider'],
  solve_captcha: [{ action: 'detect' }, { action: 'invalid' }, 'action'],
  about: [{}, { intent: 'invalid' }, 'intent'],
  provide_feedback: [{ what_happened: 'The test failed.' }, {}, 'what_happened'],
  partition: [{ action: 'new' }, { action: 'invalid' }, 'action'],
  batch: [{ steps: [{ tool: 'browser_list_tabs' }] }, { steps: 'invalid' }, 'steps'],
};

test('the example table covers every published tool exactly once', () => {
  assert.deepEqual(Object.keys(examples).map(n => 'browser_' + n).sort(), TOOLS.map(t => t.name).sort());
});
for (const [name, [valid, invalid]] of Object.entries(examples)) {
  test('published schema accepts the valid example and rejects the invalid example: ' + name, () => {
    const validate = ajv.compile(schema(name));
    assert.equal(validate(valid), true, JSON.stringify(validate.errors));
    assert.equal(validate(invalid), false, JSON.stringify(invalid));
  });
}
for (const [tool, args, field] of [
  ['browser_click', { selector: '#a', seletcor: '#b' }, 'seletcor'],
  ['browser_switch_tab', { tab_id: 5.5 }, 'tab_id'],
  ['browser_set_local_storage', { key: 'a' }, 'value'],
  ['browser_scroll', {}, 'selector|x|y'],
  ['browser_scroll', { selector: '#a', y: 1 }, 'y'],
]) {
  test('F3/F4: whole batch is rejected before its first step: ' + JSON.stringify(args), () => {
    const r = valider({ steps: [{ tool: 'browser_click', args: { selector: '#first' } }, { tool, args }] }, helpers);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.fejl[0].step, 2);
    assert.match(JSON.stringify(r.fejl), new RegExp(field));
  });
}
test('F3: unknown tool names were already rejected', () => {
  const r = valider({ steps: [{ tool: 'browser_unknown' }] }, helpers);
  assert.equal(r.ok, false); assert.match(JSON.stringify(r), /unknown tool/);
});
for (const [name, args] of [
  ['execute_script', { script: '1' }], ['select_frame', { frame_index: 0, script: '1' }],
  ['select_option', { selector: '#a', value: '' }], ['select_option', { selector: '#a', label: 'A' }],
  ['upload_file', { file_path: '/tmp/test.txt' }], ['drop_file', { selector: '#a', file_path: '/tmp/test.txt' }],
  ['set_cookies', { cookies: [{ name: 'a', value: '' }] }],
]) {
  test('existing alias remains valid in batch: ' + name + JSON.stringify(args), () => {
    const r = valider({ steps: [{ tool: 'browser_' + name, args }] }, helpers);
    assert.equal(r.ok, true, JSON.stringify(r));
  });
}
test('F8: descriptions name the actual outcomes', () => {
  const description = name => TOOLS.find(t => t.name === 'browser_' + name).description;
  assert.match(description('extract_list'), /wheel, then script/);
  assert.match(description('close_tab'), /dialog-open/);
  assert.match(description('close_tab'), /sent:\s*false/);
  assert.match(description('emulate'), /emulation-failed/);
  assert.match(description('emulate'), /not_cleared_tabs/);
});

let s, extension, home, uploadDirectory;
before(async () => {
  home = mkdtempSync(join(tmpdir(), 'fields-109-'));
  uploadDirectory = mkdtempSync(fileURLToPath(new URL('./fields-109-upload-', import.meta.url)));
  s = await server({ HOME: home, USERPROFILE: home, BROWSER_MCP_EXTENSION_ID: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_TOKEN: '' });
  const first = s.call('browser_list_tabs');
  first.catch(() => {});
  assert.ok(await venteTil(() => /listening on ws:/.test(s.log())));
  const port = Number(s.log().match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/)[1]);
  extension = await new FalskUdvidelse({ port, version: '1.37.0', svar: m => {
    if (m.method === 'list_tabs') return { tabs: [] };
    if (['execute_script', 'select_frame'].includes(m.method)) return { result: 1, method: 'debugger' };
    return { ok: true, id: 5, results: [{ ok: true }] };
  } }).forbind();
  extension.hilsen();
  const pair = await first;
  assert.equal(pair.json?.error, 'pairing-needed', pair.text);
  extension.indsaetKode(pair.json.code);
  await extension.ventPaa('pair_ok');
  assert.ok(await venteTil(() => extension.parret));
  const ready = await s.call('browser_list_tabs');
  assert.deepEqual(ready.json?.tabs, [], ready.text);
});
after(async () => {
  extension?.luk(); await s?.stop();
  if (home) rmSync(home, { recursive: true, force: true });
  if (uploadDirectory) rmSync(uploadDirectory, { recursive: true, force: true });
});

test('tools/list publishes the same schemas and corrected descriptions', async () => {
  const result = await s.rpc('tools/list', {});
  for (const name of ['extract_list', 'close_tab', 'emulate']) {
    const text = result.tools.find(t => t.name === 'browser_' + name).description;
    const expected = { extract_list: /wheel, then script/, close_tab: /dialog-open/, emulate: /emulation-failed/ };
    assert.match(text, expected[name]);
  }
  const forms = {
    upload_file: [{ file: '/tmp/test.txt' }, { file_path: '/tmp/test.txt' }, { files: ['/tmp/test.txt'] }],
    set_cookies: [{ name: 'a', value: '' }, { cookies: [{ name: 'a', value: '' }] }],
  };
  for (const [name, variants] of Object.entries(forms)) {
    for (const args of variants) {
      for (const inputSchema of [schema(name), result.tools.find(t => t.name === 'browser_' + name).inputSchema]) {
        const validate = ajv.compile(inputSchema);
        assert.equal(validate(args), true, JSON.stringify({ args, errors: validate.errors }));
      }
    }
  }
});

for (const [name, [, invalid, field]] of Object.entries(examples)) {
  test('actual server rejects before dispatch and names the field: ' + name, async () => {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_' + name, invalid);
    assert.equal(r.raw.isError, true, r.text);
    assert.equal(r.json?.sent, false, r.text);
    assert.match(r.text, new RegExp(field));
    assert.equal(extension.kommandoer.length, count, 'No command may reach the extension');
  });
}
for (const [name, [valid]] of Object.entries(examples)) {
  test('unknown fields are rejected on every tool: ' + name, async () => {
    const field = name + '_typo';
    const count = extension.kommandoer.length;
    const r = await s.call('browser_' + name, { ...valid, [field]: true });
    assert.equal(r.raw.isError, true, r.text);
    assert.equal(r.json?.sent, false, r.text);
    assert.ok(r.text.includes(field), r.text);
    assert.equal(extension.kommandoer.length, count);
  });
}
for (const [name, args, field] of [
  ['set_local_storage', { key: 'a', value: null }, 'value'],
  ['provide_feedback', { what_happened: ' \n ' }, 'what_happened'],
  ['ask_user', { message: '' }, 'message'],
  ['ask_user', { message: 'Test', fields: [{ name: 'a' }] }, 'label'],
  ['ask_user', { message: 'Test', fields: [{ name: 'a', label: 'A', type: 'otp' }] }, 'type'],
  ['ask_user', { message: 'Test', fields: [{ name: 'a', label: 'A', typo: true }] }, 'typo'],
  ['upload_file', { files: [] }, 'files'],
  ['upload_file', { files: 7, file: 'test.txt' }, 'files'],
  ['set_cookies', { cookies: [] }, 'cookies'],
  ['set_cookies', { cookies: [{ name: 'a' }] }, 'value'],
  ['set_cookies', { cookies: [{ name: 'a', value: '', secure: 'yes' }] }, 'secure'],
  ['fetch', { url: 'not a URL' }, 'url'],
  ['fetch', { url: 'http://localhost:22086/' }, 'url'],
  ['fetch', { url: 'https://test:fixture@example.test/' }, 'url'],
  ['fetch', { url: 'https://example.test/', method: 'BAD METHOD' }, 'method'],
  ['fetch', { url: 'https://example.test/', method: 'TRACE' }, 'method'],
  ['fetch', { url: 'https://example.test/', method: 'GET', body: 'ignored' }, 'body'],
  ['fetch', { url: 'https://example.test/', headers: { a: 12 } }, 'headers'],
  ['click', { selector: '#a', seletcor: '#b' }, 'seletcor'],
]) {
  test('edge case is rejected before dispatch: ' + name + JSON.stringify(args), async () => {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_' + name, args);
    assert.equal(r.raw.isError, true, r.text);
    assert.equal(r.json?.sent, false, r.text);
    assert.match(r.text, new RegExp(field));
    assert.equal(extension.kommandoer.length, count);
  });
}
for (const [args, reason] of [
  [{}, /exactly one of selector \(.*\) or url/],
  [{ selector: 'a' }, /path is required/],
  [{ selector: 'a', path: '   ' }, /path is required/],
  [{ selector: 'a', path: 'a.bin', timeout_ms: '5000' }, /timeout_ms must be a number of at least 1000/],
  [{ selector: 'a', path: 'a.bin', overwrite: 'yes' }, /overwrite must be true or false/],
  [{ selector: 'a', path: 'a.bin', typo: true }, /"typo" is an unknown field/],
]) {
  test('browser_download keeps its own refusal with a note: ' + JSON.stringify(args), async () => {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_download', args);
    assert.equal(r.raw.isError, true, r.text);
    assert.equal(r.json?.error, 'invalid-argument', r.text);
    assert.equal(r.json?.sent, false, r.text);
    assert.match(r.json?.note || '', reason);
    assert.match(r.json?.note || '', /Nothing was downloaded/);
    assert.equal(extension.kommandoer.length, count);
  });
}
test('an unknown key beside tool and args is refused by name before the first batch step', async () => {
  const count = extension.kommandoer.length;
  const r = await s.call('browser_batch', { steps: [
    { tool: 'browser_set_local_storage', args: { key: 'a', value: 'changed' } },
    { tool: 'browser_click', args: { selector: '#a' }, typo: true },
  ] });
  assert.equal(r.raw.isError, true, r.text);
  assert.equal(r.json?.sent, false, r.text);
  assert.match(r.text, /typo.*is an unknown step field/);
  assert.equal(extension.kommandoer.length, count);
});
test('invalid later batch step prevents earlier writes, including unknown step keys', async () => {
  for (const bad of [
    { tool: 'browser_switch_tab', args: { tab_id: 5.5 } },
    { tool: 'browser_click', args: { selector: '#a', typo: true } },
    { tool: 'browser_click', args: { selector: '#a' }, typo: true },
  ]) {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_batch', { steps: [
      { tool: 'browser_set_local_storage', args: { key: 'a', value: 'changed' } }, bad,
    ] });
    assert.equal(r.json?.sent, false, r.text);
    assert.equal(extension.kommandoer.length, count);
  }
});
test('valid aliases and empty values really reach the extension unchanged', async () => {
  for (const [name, args] of [
    ['execute_script', { script: '1' }], ['select_option', { selector: '#a', value: '' }],
    ['scroll', { x: 0, y: 0 }], ['scroll', { selector: '#top' }],
    ['scroll', { y: -50 }], ['select_option', { selector: '#a', label: 'A' }],
    ['select_frame', { frame_index: 0, script: '1' }],
    ['set_cookies', { name: 'one', value: '' }], ['set_local_storage', { key: '', value: '' }],
    ['ask_user', { message: 'Test', fields: [] }],
    ['set_cookies', { cookies: [{ name: 'a', value: '' }] }],
  ]) {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_' + name, args);
    assert.notEqual(r.raw.isError, true, r.text);
    const command = extension.kommandoer.slice(count).find(c => c.method === name);
    assert.ok(command, name + ' must be sent');
    for (const [key, value] of Object.entries(args)) assert.deepEqual(command.params[key], value);
  }
  const r = await s.call('browser_provide_feedback', { what_happened: 'A useful report.' });
  assert.notEqual(r.raw.isError, true, r.text);
  const path = join(home, '.browser-mcp/feedback.jsonl');
  assert.ok(existsSync(path)); assert.match(readFileSync(path, 'utf8'), /A useful report/);
});
test('upload file, file_path and legacy files:string preserve path validation and dispatch', async () => {
  writeFileSync(join(uploadDirectory, 'fixture.txt'), 'fixture');
  const file = realpathSync.native(join(uploadDirectory, 'fixture.txt'));   // the server sends the canonical path
  for (const name of ['upload_file', 'drop_file']) {
    for (const key of ['file', 'file_path', 'files', 'array']) {
      const count = extension.kommandoer.length;
      const r = await s.call('browser_' + name, { selector: '#upload', [key === 'array' ? 'files' : key]: key === 'array' ? [file] : file });
      assert.notEqual(r.raw.isError, true, r.text);
      assert.deepEqual(extension.kommandoer.slice(count).find(c => c.method === name)?.params.files, [file]);
    }
  }
});

test('valid aliases execute inside batch, including every file and cookie form', async () => {
  writeFileSync(join(uploadDirectory, 'batch.txt'), 'fixture');
  const file = realpathSync.native(join(uploadDirectory, 'batch.txt'));   // the server sends the canonical path
  const cases = [
    ['execute_script', { script: '1' }], ['select_frame', { frame_index: 0, script: '1' }],
    ['select_option', { selector: '#a', value: '' }], ['select_option', { selector: '#a', label: 'A' }],
    ['set_cookies', { name: 'one', value: '' }],
    ['set_cookies', { cookies: [{ name: 'many', value: '' }] }],
    ['scroll', { selector: '#top' }], ['scroll', { y: -1 }],
  ];
  for (const name of ['upload_file', 'drop_file']) {
    for (const args of [{ file }, { file_path: file }, { files: file }, { files: [file] }]) {
      cases.push([name, { selector: '#upload', ...args }]);
    }
  }
  for (const [name, args] of cases) {
    const count = extension.kommandoer.length;
    const r = await s.call('browser_batch', { steps: [{ tool: 'browser_' + name, args }] });
    assert.notEqual(r.raw.isError, true, name + ': ' + r.text);
    const command = extension.kommandoer.slice(count).find(c => c.method === name);
    assert.ok(command, name + ' must execute inside batch: ' + r.text);
    if (name.endsWith('_file')) assert.deepEqual(command.params.files, [file]);
    else for (const [key, value] of Object.entries(args)) assert.deepEqual(command.params[key], value);
  }
});
