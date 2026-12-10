/**
 * Claude Code plugin bundle.
 *
 * Layout follows agent360dev/computerMCP and the Claude Code plugin docs
 * (https://code.claude.com/docs/en/plugins/manifest-reference,
 * https://code.claude.com/docs/en/plugins/marketplace-reference,
 * https://code.claude.com/docs/en/plugins/components):
 * marketplace.json at the repo root, plugin.json under plugin/, skills
 * beside the manifest (never inside .claude-plugin/), and a README long
 * enough for the plugin directory.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (p) => readFileSync(join(rod, p), 'utf8');
const json = (p) => JSON.parse(laes(p));

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

test('marketplace.json matches the Claude Code marketplace schema', () => {
  const marked = json('.claude-plugin/marketplace.json');
  assert.match(marked.name, ID, 'marketplace name');
  assert.equal(marked.name.includes('..'), false);
  assert.equal(typeof marked.owner?.name, 'string');
  assert.ok(marked.owner.name.length > 0);
  assert.ok(Array.isArray(marked.plugins) && marked.plugins.length === 1);
  const indgang = marked.plugins[0];
  assert.equal(indgang.name, 'browser-mcp');
  assert.match(indgang.name, ID);
  assert.equal(indgang.source, './plugin', 'relative source, resolved from the marketplace root');
  assert.match(indgang.version, /^\d+\.\d+\.\d+$/);
  assert.equal(typeof indgang.description, 'string');
  assert.equal(indgang.license, 'MIT');
  assert.doesNotThrow(() => new URL(indgang.homepage));
});

test('plugin.json matches the Claude Code manifest schema and starts @latest', () => {
  const plugin = json('plugin/.claude-plugin/plugin.json');
  const marked = json('.claude-plugin/marketplace.json').plugins[0];
  assert.equal(plugin.name, 'browser-mcp');
  assert.match(plugin.name, KEBAB, 'plugin names are kebab-case');
  assert.equal(plugin.version, marked.version, 'plugin.json wins at install; the entry must not disagree');
  assert.equal(plugin.description, marked.description);
  assert.equal(typeof plugin.author?.name, 'string');
  assert.ok(plugin.author.name.length > 0);
  assert.equal(plugin.license, 'MIT');
  assert.doesNotThrow(() => new URL(plugin.homepage));
  assert.equal(plugin.repository, 'https://github.com/agent360dev/browser-mcp');
  const srv = plugin.mcpServers?.['browser-mcp'];
  assert.equal(srv?.command, 'npx');
  assert.deepEqual(srv?.args, ['-y', '@agent360/browser-mcp@latest']);
  assert.equal([srv.command, ...srv.args].join(' '), 'npx -y @agent360/browser-mcp@latest');
});

test('the skill sits beside the manifest and says when to use Browser MCP', () => {
  const mappe = 'plugin/skills/when-to-use-browser-mcp';
  assert.equal(statSync(join(rod, mappe)).isDirectory(), true);
  const skill = laes(`${mappe}/SKILL.md`);
  assert.match(skill, /^---\n/);
  const front = skill.split('---')[1];
  assert.match(front, /^name: when-to-use-browser-mcp$/m, 'name must match the skill directory');
  assert.match(front, /^description: ".+"$/m);
  assert.doesNotMatch(front, /^description:\s*\[/m, 'description must be one string, not a list');
  assert.match(front, /login/i);
  assert.match(front, /2FA/);
  assert.match(front, /CAPTCHA/);
  const inde = readdirSync(join(rod, 'plugin/.claude-plugin')).sort();
  assert.deepEqual(inde, ['icon.png', 'plugin.json'], 'skills do not load from .claude-plugin/');
});

test('the plugin folder can be submitted: README of 40 words and a license', () => {
  const md = laes('plugin/README.md');
  const prosa = md.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]+`/g, ' ');
  const ord = prosa.split(/\s+/).filter(Boolean);
  assert.ok(ord.length >= 40, `plugin README has ${ord.length} words outside code`);
  assert.match(laes('plugin/LICENSE'), /MIT License/);
  assert.match(json('plugin/.claude-plugin/plugin.json').license, /^MIT$/);
});

test('README details section documents the two /plugin commands', () => {
  for (const fil of ['README.md', 'mcp-server/README.md']) {
    const md = laes(fil);
    const blok = md.match(/<details>\s*<summary>Cursor, VS Code, Codex, and other clients<\/summary>([\s\S]*?)<\/details>/);
    assert.ok(blok, `${fil} is missing the other-clients <details>`);
    assert.match(blok[1], /\/plugin marketplace add agent360dev\/browser-mcp/);
    assert.match(blok[1], /\/plugin install browser-mcp(?!@)/);
    assert.match(blok[1], /npx @agent360\/browser-mcp@latest/);
    assert.equal((md.match(/<details>/g) || []).length, 1, `${fil} should keep a single details section`);
  }
});
