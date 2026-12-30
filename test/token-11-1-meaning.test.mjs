import './token-11-1-mirrors.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { TOOLS } from '../mcp-server/tools.js';
const notes = JSON.parse(readFileSync(new URL('./token-11-1-notes.json', import.meta.url)));
const source = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');

test('11.1: page content discloses truncation, its default cap and the original length', () => {
  const t = TOOLS.find(t => t.name === 'browser_get_page_content');
  assert.match(t.description, /30000/);
  assert.match(t.description, /truncated\s*:\s*true/);
  assert.match(t.description, /total_chars/);
  assert.match(t.inputSchema.properties.max_chars.description, /30000/);
  // No text on this tool may promise the whole page, in the wording the review tried or in a near one.
  const promise = /\b(?:complete|entire|whole|full) (?:page|document|text|content)|\ball (?:of )?(?:the )?(?:page|text|content)|\balways\b|never (?:cut|truncated|shortened)|without (?:a )?(?:cap|limit|truncation)/i;
  for (const text of [t.description, ...Object.values(t.inputSchema.properties).map(p => p.description)]) assert.doesNotMatch(text, promise);
});
for (const note of notes) test(`11.1: ${note.id} retains the reviewed rules in the actual extension`, () => {
  assert.ok(source.includes(note.after_source), `missing reviewed note: ${note.id}`);
  assert.equal(vm.runInNewContext(note.after_source), note.after, 'fixture must contain the actual client text');
  assert.ok(note.after.length < note.before.length, 'shortening must be real');
  assert.ok(!source.includes(note.before_source), 'old long note still present');
});
test('11.1: the reading lock note remains byte for byte', () => {
  const locked = JSON.parse(readFileSync(new URL('./token-11-1-locked.json', import.meta.url)));
  for (const text of locked) assert.ok(source.includes(text), 'locked reading note changed');
});
