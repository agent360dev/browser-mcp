/**
 * `npx skills add agent360dev/browser-mcp` (README) must reach the setup skill. The skills CLI reads skills from
 * `.claude-plugin/marketplace.json` (our `plugin/`) and from the folders in `skills.sh.json`; it does not walk `plugins/`.
 * Measured 22/12-2026 with skills 1.12.2: without skills.sh.json it listed only when-to-use-browser-mcp.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (f) => readFileSync(join(rod, f), 'utf8');

test('skills.sh.json names the folder that holds the get-started skill', () => {
  const { paths } = JSON.parse(laes('skills.sh.json'));
  // The CLI drops entries that do not start with "./".
  assert.ok(paths.every((p) => p.startsWith('./')), `entries must start with ./: ${paths}`);
  assert.ok(paths.some((p) => existsSync(join(rod, p, 'get-started', 'SKILL.md'))), 'no listed folder holds get-started/SKILL.md');
});

// The skill carries no install command of its own: a `npx ...@latest` line is blocked by Claude's plugin directory
// (test/plugin-npx-latest.test.mjs), so it sends the user to the install page instead.
test('the setup skill points to the install instructions and never copies the extension', () => {
  const skill = laes('plugins/agent360-browser-mcp/skills/get-started/SKILL.md');
  assert.match(skill, /https:\/\/browsermcp\.dev\/#install/);
  assert.doesNotMatch(skill, /browser-mcp(?:@\S+)? install(?![^\n]*--skip-extension)/);
});

// The licence line names Agent360 only, like LICENSE. Gustav approved that wording on 19 December 2026; a merge on
// 22 December brought the older line back.
test('both READMEs give the skills command, and the licence line names Agent360 only', () => {
  for (const f of ['README.md', 'mcp-server/README.md']) {
    assert.match(laes(f), /^npx skills add agent360dev\/browser-mcp$/m, f);
    assert.match(laes(f), /^MIT - \[Agent360\]\(https:\/\/agent360\.dk\)$/m, f);
  }
});
