// Regression tests for the actual shared tools/call reply handler.
// Copy this file and token-svar-11-2.chrome.json to test/ before running.
import './token-svar-11-2-kopier.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
const start = source.indexOf('mcpServer.setRequestHandler(CallToolRequestSchema,');
const end = source.indexOf('const HEMMELIG_FRIST_MS', start);
assert.ok(start >= 0 && end > start, 'The reply handler must be present');
const handlerSource = source.slice(start, end);
const corpus = JSON.parse(readFileSync(new URL('./token-svar-11-2.chrome.json', import.meta.url), 'utf8'));
const jsonPart = value => ({ type: 'text', text: JSON.stringify(value, null, 2) });
const canonical = text => {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && JSON.stringify(value, null, 2) === text;
  } catch { return false; }
};
function meaning(result) {
  return {
    ...result,
    content: result.content.map(part => {
      if (part.type !== 'text') return part;
      try { return { ...part, text: JSON.parse(part.text) }; } catch { return part; }
    }),
  };
}
function harness({ reply, rest = null, guardNote = null, connectionNote = null, lane = true, busy = false } = {}) {
  let handler;
  const calls = [];
  const standardBane = { batchRest: rest };
  vm.runInNewContext(handlerSource, {
    CallToolRequestSchema: 'call', standardBane,
    mcpServer: { setRequestHandler(schema, callback) { assert.equal(schema, 'call'); handler = callback; } },
    async kaldVaerktoej(request, state) {
      calls.push(request.params.name);
      state.laneKald = lane; state.laneBusy = busy;
      return structuredClone(reply);
    },
    restTilSvar: value => structuredClone(value),
    faneVagt: {
      noteCall: () => calls.push('guard'),
      withNote: (lane, result) => { if (guardNote) result.content.push(structuredClone(guardNote)); },
    },
    medForbindelsesNote(result) {
      if (connectionNote) result.content.push(structuredClone(connectionNote));
      return result;
    },
  });
  assert.equal(typeof handler, 'function');
  return { run: (name = 'browser_any_tool', signal) => handler({ params: { name, arguments: {} } }, { signal }), standardBane, calls };
}

test('all captured Chrome answers keep every field and remove all eligible indentation', async t => {
  assert.equal(corpus.records.length, 16, 'Do not silently remove hard cases from the recorded sample');
  const names = new Set(corpus.records.map(record => record.name));
  for (const name of ['browser_navigate', 'browser_list_tabs', 'browser_batch', 'browser_snapshot', 'browser_unknown_11_2']) assert.ok(names.has(name));
  let before = 0, after = 0;
  const remaining = [];
  const groups = {};
  for (const { name, result } of corpus.records) {
    const output = await harness({ reply: result }).run(name);
    assert.deepEqual(meaning(output), meaning(result), `${name}: fields or values changed`);
    assert.equal(output.content.length, result.content.length, `${name}: lost a content part`);
    const group = groups[name] ||= { before: 0, after: 0 };
    for (let i = 0; i < result.content.length; i++) {
      const old = result.content[i], next = output.content[i];
      if (old.type !== 'text') { assert.deepEqual(next, old); continue; }
      before += old.text.length; after += next.text.length;
      group.before += old.text.length; group.after += next.text.length;
      if (canonical(old.text)) {
        if (next.text !== JSON.stringify(JSON.parse(old.text))) remaining.push(name);
      } else assert.equal(next.text, old.text, `${name}: plain text changed`);
    }
  }
  t.diagnostic(JSON.stringify({ answers: corpus.records.length, before, after, reduction: (before - after) / before, groups }));
  assert.deepEqual(remaining, [], 'Some tools still send indented JSON');
  assert.ok(after < before, 'The saved sample must actually become shorter');
});

test('objects and arrays preserve arbitrary future fields, string spaces, Unicode and nested JSON strings', async () => {
  const values = [
    { ok: true, extra: { values: [false, null, 0, -2.5, 1e30], empty: {} } },
    [{ url: 'http://127.0.0.1/a?x=1', active: false, emulating: null }, { title: 'æøå 🧪' }],
    { text: 'first\n  second\tline  ', escaped: '\\n', json: '{\n  "keep": true\n}' },
    { '10': 'ten', '2': 'two', __future_field__: { a: [], b: '' } },
    [], {},
  ];
  for (const value of values) {
    const output = await harness({ reply: { content: [jsonPart(value)] } }).run();
    assert.deepEqual(JSON.parse(output.content[0].text), value);
    assert.equal(output.content[0].text, JSON.stringify(value));
  }
});

test('JSON whose spelling carries information is kept byte for byte', async () => {
  const texts = [
    '{\n  "n": 9007199254740993\n}',
    '{\n  "same": 1,\n  "same": 2\n}',
    '{\n  "n": -0\n}', '{\n  "n": 1e400\n}', '{\n  "n": 1.000\n}',
    '{\n  "10": 10,\n  "2": 2\n}', '{\n  "letter": "\\u0061"\n}',
    '{\r\n  "x": 1\r\n}', '{\n    "x": 1\n}', '{\n  "x": 1\n}\n',
    '[\n  9007199254740993\n]', '{\n  invalid\n}',
  ];
  const reply = { content: texts.map(text => ({ type: 'text', text })) };
  assert.deepEqual(await harness({ reply }).run(), reply);
});

test('plain text, primitive JSON, Markdown and already compact JSON stay byte identical', async () => {
  const texts = ['Line one\n  Line two  ', 'null', 'true', '123', '"two  words"', '{"x":1}', '```json\n{\n  "x": 1\n}\n```'];
  const reply = { content: texts.map(text => ({ type: 'text', text })) };
  assert.deepEqual(await harness({ reply }).run(), reply);
});

test('all text parts are packed while images, resources, annotations and error flags survive', async () => {
  const reply = {
    isError: true, structuredContent: { original: { stays: '  ' } }, _meta: { label: 'keep' },
    content: [
      { ...jsonPart({ ok: false, sent: false, note: 'Do not repeat.\n  Wait.' }), annotations: { audience: ['assistant'] } },
      { type: 'image', data: 'AA==', mimeType: 'image/png' },
      { type: 'resource', resource: { uri: 'test://local', text: '{\n  "keep": 1\n}', mimeType: 'application/json' } },
      jsonPart([{ arbitrary: true }]),
    ],
  };
  const output = await harness({ reply }).run('browser_other_future_tool');
  assert.deepEqual(meaning(output), meaning(reply));
  assert.equal(output.content[0].text, JSON.stringify(JSON.parse(reply.content[0].text)));
  assert.equal(output.content[3].text, '[{"arbitrary":true}]');
});

test('packing happens after pending batch answers and both sources of notes', async () => {
  const rest = [jsonPart({ previous_batch: { stopped: true, sent: 'unknown' } })];
  const guardNote = jsonPart({ closed_tabs: [{ tab_id: 7, reason: 'limit' }] });
  const connectionNote = jsonPart({ connection: { count: 2, warning: 'Keep this warning.' } });
  const reply = { content: [jsonPart({ ok: true })] };
  const h = harness({ reply, rest, guardNote, connectionNote });
  const output = await h.run();
  const expected = [...rest, ...reply.content, guardNote, connectionNote];
  assert.equal(h.standardBane.batchRest, null);
  assert.deepEqual(h.calls, ['browser_any_tool', 'guard']);
  assert.deepEqual(output.content.map(part => JSON.parse(part.text)), expected.map(part => JSON.parse(part.text)));
  for (const part of output.content) assert.equal(part.text, JSON.stringify(JSON.parse(part.text)));
  const again = await harness({ reply: output }).run();
  assert.deepEqual(again, output, 'Packing twice must be harmless');
});

test('a busy, non-lane or aborted call still leaves the pending batch answer for later', async () => {
  for (const options of [{ busy: true }, { lane: false }, { signal: { aborted: true } }]) {
    const rest = [jsonPart({ previous_batch: true })];
    const h = harness({ reply: { content: [jsonPart({ ok: false })] }, rest, ...options });
    const output = await h.run('browser_any_tool', options.signal);
    assert.equal(h.standardBane.batchRest, rest);
    assert.equal(output.content.length, 1);
    assert.equal(output.content[0].text, '{"ok":false}');
  }
});

test('fields that are null or empty text are packed, never dropped to save more', async () => {
  const value = { title: '', emulating: null, tabs: [{ id: 1, url: '', group: null }], list: [null, ''] };
  const output = await harness({ reply: { content: [jsonPart(value)] } }).run('browser_list_tabs');
  assert.equal(output.content[0].text, '{"title":"","emulating":null,"tabs":[{"id":1,"url":"","group":null}],"list":[null,""]}');
});

// The neighboring suites look for fields in the text of real server answers. A pattern that demands a space after the colon turns
// red on a packed answer or, in a retry loop, silently stops retrying. Each pattern must accept both layouts.
test('neighboring suites recognize the same field in packed and in indented answers', () => {
  const expected = [
    ['batch.test.mjs', 'error', 'lane-busy', 2],
    ['batch.test.mjs', 'error', 'profile-not-connected', 1],
    ['dialog-action-90-server.test.mjs', 'error', 'action-required', 1],
    ['dialog-action-90-server.test.mjs', 'sent', false, 1],
    ['handover-e7-attrap.test.mjs', 'ok', true, 1],
  ];
  const wrong = [];
  for (const [file, key, value, count] of expected) {
    const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    const literals = [...text.matchAll(new RegExp(`/([^/\\r\\n]*"${key}": ?\\??${JSON.stringify(value)}[^/\\r\\n]*)/`, 'g'))].map(match => match[1]);
    assert.equal(literals.length, count, `${file}: expected ${count} pattern(s) for ${key}`);
    for (const literal of literals) {
      for (const indent of [0, 2]) {
        if (!new RegExp(literal).test(JSON.stringify({ [key]: value }, null, indent))) wrong.push(`${file}: /${literal}/ misses ${indent ? 'indented' : 'packed'} JSON`);
      }
    }
  }
  assert.deepEqual(wrong, [], 'A neighboring suite depends on JSON indentation');
});
