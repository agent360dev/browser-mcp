import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const content = resolve(process.env.SVAERM_CONTENT_ROOT || join(root, 'content'));
const comparisons = readdirSync(content).filter(name => /^browsermcp-compare-.*\.md$/.test(name));
const learnPage = 'browsermcp-learn-control-your-real-chrome.md';

test('comparison and real-Chrome pages use absolute activity dates', () => {
  assert.ok(comparisons.length >= 6, 'The comparison pages must be scanned');
  const relative = /\b(?:days?|weeks?|months?|years?)\s+ago\b|\babout\s+[^\n.!?;|]{0,80}\b(?:months?|years?)\b|\bseven\s+and\s+a\s+half\b|\b(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen)\s+months?\s+without\b/gi;
  const failures = [];
  for (const name of [...comparisons, learnPage]) {
    readFileSync(join(content, name), 'utf8').split('\n').forEach((line, index) => {
      for (const match of line.matchAll(relative)) failures.push(`${name}:${index + 1}: ${match[0]}`);
    });
  }
  assert.deepEqual(failures, [], 'Replace elapsed-time claims with dated measurements');
});

test('normalized commit table cells carry the observation date', () => {
  const failures = [];
  // These tables already document dated commit measurements. The browser-use
  // source records pushed_at instead; it needs a fresh commit measurement first.
  for (const name of ['browsermcp-compare-mcp-chrome.md', 'browsermcp-compare-mcp-servers.md', learnPage]) {
    const lines = readFileSync(join(content, name), 'utf8').split('\n');
    let commitColumn = -1;
    lines.forEach((line, index) => {
      if (!line.startsWith('|')) { commitColumn = -1; return; }
      const cells = line.split('|').slice(1, -1).map(cell => cell.trim());
      if (cells.includes('Last commit')) commitColumn = cells.indexOf('Last commit');
      // Some side-by-side tables put the metric in the first column.
      const values = cells[0] === 'Last commit' ? cells.slice(1) : [cells[commitColumn]];
      for (const value of values) {
        if (value && /\d{4}-\d{2}-\d{2}|\d{1,2} [A-Z][a-z]+ 20\d{2}/.test(value)
            && !/\(measured (?:\d{4}-\d{2}-\d{2}|\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d{2})\)/.test(value)) {
          failures.push(`${name}:${index + 1}: ${value}`);
        }
      }
    });
  }
  assert.deepEqual(failures, [], 'A last-commit date is only meaningful with its measurement date');
});
