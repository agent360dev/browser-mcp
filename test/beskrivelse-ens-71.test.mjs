/**
 * Plan 7.1b (BMCP-R1): the five package files and the plugin manifests say the same short sentence in `description`.
 *
 * Gustav approved the first wording on 11/12-2026 23.05 and this one (85 characters) on 19/12-2026 20.54 (card BMCP-137-KORTTEKST).
 * It is his text, character for character, full stop included.
 * npm (package.json), the MCP registry / VS Code / PulseMCP (server.json, mcp-server/server.json), the Gemini gallery
 * (gemini-extension.json) and the MCPB bundle (mcpb-manifest.json) all read this one field. Before 7.1b they carried
 * five different sentences, and three of them promised "47 tools" that nobody kept in step.
 *
 * The plugin manifests (Cursor marketplace entry, the three plugin.json files in plugins/agent360-browser-mcp/) said
 * "Drive your logged-in Chrome from MCP clients that run local servers. Needs our Chrome extension." and now say it too
 * (the coordinator added them to 7.1b: "Alle andre steder siger det samme som Q6b"). The Cursor marketplace's own
 * `metadata.description` ("Plugins from Agent360.") describes the marketplace, not the plugin, and stays.
 *
 * ONE source: KORT below. The files are held up against it, not against each other. A change to the wording is one
 * edit here plus the five files, and this test names every file that disagrees.
 *
 * Limit: the MCP registry schema (https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json,
 * definitions.ServerDetail.properties.description) says minLength 1 and maxLength 100. The registry answers a longer
 * description with a 422 AFTER npm is already published (see test/release-coherence.test.mjs).
 *
 * The Claude Code plugin (plugins[0] in .claude-plugin/marketplace.json and plugin/.claude-plugin/plugin.json) said "Drive the
 * Chrome you are already signed into. It can stop and ask you for a 2FA code, a CAPTCHA, or a choice only you can make." and now
 * says the short text too. The marketplace's own top-level line there ("Browser MCP: the Chrome you are already signed into, for
 * logins, 2FA, and CAPTCHA.") is NOT part of this sentence and stays (open point for track 5.4: it promises CAPTCHA).
 *
 * `long_description` in mcpb-manifest.json is a different field and is not part of this sentence.
 *
 * SV_BESKRIVELSE_ROOT runs the same checks against a saved copy of the old files (red before the change, green after).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROD = resolve(process.env.SV_BESKRIVELSE_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'));
const laes = (f) => JSON.parse(readFileSync(join(ROD, f), 'utf8'));

// The wording of BMCP-R1 (Gustav, Godkend 11/12 23.05) had 88 characters; the 1.37 sentence below has 85.
// 1.37 (row 9.5b, fuld-review C4): «can ask you on the page for a 2FA code» (Gustav's wording of 11/12 23.05) said what 1.36 does; from 1.37 the agent is told to
// never ask for a code with browser_ask_user, and the code is typed in the extension's popup. The sentence now uses README's own words, «can stop and ask you for a 2FA
// code» (README.md line 3), and nothing else is changed. 85 characters. Gustav approved this 85-character sentence on 19/12-2026 20.54 (card BMCP-137-KORTTEKST).
const KORT = 'Your AI agent works in your signed-in Chrome and can stop and ask you for a 2FA code.';
const REGISTER_MAKS = 100;

const FILER = ['mcp-server/package.json', 'server.json', 'mcp-server/server.json', 'gemini-extension.json', 'mcpb-manifest.json'];
// Plugin manifests of the agent360-browser-mcp plugin (Claude, Cursor, Agent Plugins 1.0.0) and its Cursor marketplace entry.
const PLUGIN_FILER = ['plugins/agent360-browser-mcp/plugin.json', 'plugins/agent360-browser-mcp/.claude-plugin/plugin.json',
  'plugins/agent360-browser-mcp/.cursor-plugin/plugin.json'];
const CURSOR_MARKEDSPLADS = '.cursor-plugin/marketplace.json';
// The Claude Code plugin: the entry in the marketplace (plugins[0]) and plugin/.claude-plugin/plugin.json. test/plugin-manifest.test.mjs
// requires these two to be equal. The marketplace's own top-level description is a different line and is not part of this sentence.
const CLAUDE_CODE_MARKEDSPLADS = '.claude-plugin/marketplace.json';
const CLAUDE_CODE_PLUGIN = 'plugin/.claude-plugin/plugin.json';

test('the short text is 85 characters and fits the registry limit of 100', () => {
  assert.equal(KORT.length, 85, 'the wording is 85 characters - the constant above was edited');
  assert.ok(KORT.length >= 1 && KORT.length <= REGISTER_MAKS, `the registry takes 1-${REGISTER_MAKS} characters, the text has ${KORT.length}`);
  assert.equal(KORT, KORT.trim(), 'no leading or trailing whitespace');
  assert.ok(KORT.endsWith('2FA code.'), 'the full stop belongs to the approved wording');
});

test('all five package files carry exactly the approved short text in description', () => {
  const forkerte = [];
  for (const f of FILER) {
    const d = laes(f).description;
    if (d !== KORT) forkerte.push(`${f}: ${JSON.stringify(d)}`);
  }
  assert.deepEqual(forkerte, [], `these files do not say the approved short text:\n${forkerte.join('\n')}`);
});

test('every description that the MCP registry reads is within its 100 character limit', () => {
  for (const f of ['server.json', 'mcp-server/server.json']) {
    const d = laes(f).description;
    assert.equal(typeof d, 'string', `${f}: description is missing`);
    assert.ok(d.length >= 1 && d.length <= REGISTER_MAKS, `${f}: description is ${d.length} characters (registry maximum ${REGISTER_MAKS})`);
  }
});

test('the MCPB long_description is still its own text and was not replaced by the short sentence', () => {
  const m = laes('mcpb-manifest.json');
  assert.equal(typeof m.long_description, 'string', 'long_description is gone from mcpb-manifest.json');
  assert.notEqual(m.long_description, KORT);
  assert.match(m.long_description, /Chrome Web Store/, 'long_description no longer tells the user to install the extension');
});

test('the plugin manifests and the Cursor marketplace entry carry exactly the approved short text', () => {
  const forkerte = [];
  for (const f of PLUGIN_FILER) {
    const d = laes(f).description;
    if (d !== KORT) forkerte.push(`${f}: ${JSON.stringify(d)}`);
  }
  const mk = laes(CURSOR_MARKEDSPLADS);
  const post = (mk.plugins || []).filter((p) => p.name === 'agent360-browser-mcp');
  assert.equal(post.length, 1, `${CURSOR_MARKEDSPLADS}: expected exactly one agent360-browser-mcp entry, found ${post.length}`);
  if (post[0].description !== KORT) forkerte.push(`${CURSOR_MARKEDSPLADS} (plugin entry): ${JSON.stringify(post[0].description)}`);
  assert.deepEqual(forkerte, [], `these plugin descriptions do not say the approved short text:\n${forkerte.join('\n')}`);
});

test('the Cursor marketplace keeps its own description, "Plugins from Agent360."', () => {
  assert.equal(laes(CURSOR_MARKEDSPLADS).metadata?.description, 'Plugins from Agent360.', 'the marketplace description is not the plugin sentence');
});

test('the Claude Code plugin (marketplace entry and plugin.json) carries exactly the approved short text', () => {
  const mk = laes(CLAUDE_CODE_MARKEDSPLADS);
  assert.equal(mk.plugins?.length, 1, `${CLAUDE_CODE_MARKEDSPLADS}: expected exactly one plugin entry`);
  const forkerte = [];
  if (mk.plugins[0].description !== KORT) forkerte.push(`${CLAUDE_CODE_MARKEDSPLADS} (plugins[0]): ${JSON.stringify(mk.plugins[0].description)}`);
  const p = laes(CLAUDE_CODE_PLUGIN).description;
  if (p !== KORT) forkerte.push(`${CLAUDE_CODE_PLUGIN}: ${JSON.stringify(p)}`);
  assert.deepEqual(forkerte, [], `these Claude Code plugin descriptions do not say the approved short text:\n${forkerte.join('\n')}`);
});

test('the Claude Code marketplace keeps its own top-level description (not the plugin sentence)', () => {
  const d = laes(CLAUDE_CODE_MARKEDSPLADS).description;
  assert.equal(typeof d, 'string', `${CLAUDE_CODE_MARKEDSPLADS}: the marketplace description is gone`);
  assert.notEqual(d, KORT, 'the marketplace line is its own text, not the plugin sentence');
});
