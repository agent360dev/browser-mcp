/**
 * No file in a plugin or skill folder runs npx with `@latest`.
 *
 * Why: Claude's directory blocks it: «Pin every package that a launcher runs to an exact version ... not a range or `@latest`»
 * (https://claude.com/docs/plugins/pre-submission-checklist).
 *
 * `plugin/` is NOT the folder sent to the directory (that is plugins/agent360-browser-mcp): it is what the repository's own
 * marketplace installs, and it follows @latest on purpose (test/plugin-manifest.test.mjs holds that). Its files are named
 * below one by one, so a new one fails here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const FOELGER_LATEST = ['plugin/.claude-plugin/plugin.json', 'plugin/README.md', 'plugin/skills/when-to-use-browser-mcp/SKILL.md'];

function filer(mappe) {
  if (!existsSync(mappe)) return [];
  return readdirSync(mappe, { withFileTypes: true }).flatMap((d) => {
    const sti = join(mappe, d.name);
    if (d.isDirectory()) return filer(sti);
    return /\.(png|svg|jpg)$/.test(d.name) ? [] : [sti];
  });
}

// A command line in text, or a server entry in JSON where "npx" and the package stand on different lines.
function koererLatest(sti) {
  const tekst = readFileSync(sti, 'utf8');
  if (/\bnpx\b[^\n`]*@latest\b/.test(tekst)) return true;
  if (!sti.endsWith('.json')) return false;
  const led = (v) => {
    if (!v || typeof v !== 'object') return false;
    if (v.command === 'npx' && (v.args || []).some((a) => /@latest$/.test(a))) return true;
    return Object.values(v).some(led);
  };
  return led(JSON.parse(tekst));
}

const fundet = ['plugins', 'plugin', 'skills'].flatMap((m) => filer(join(rod, m)))
  .filter(koererLatest).map((f) => relative(rod, f).split(sep).join('/')).sort();

test('no file under plugins/, plugin/ or skills/ runs npx with @latest, apart from the named files of plugin/', () => {
  assert.deepEqual(fundet.filter((f) => !FOELGER_LATEST.includes(f)), []);
});

test('each named exception still runs @latest, so the list holds nothing stale', () => {
  assert.deepEqual(FOELGER_LATEST.filter((f) => !fundet.includes(f)), []);
});
