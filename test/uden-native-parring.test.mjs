// 1.37 ships without the two-click pairing path through Chrome's native messaging (removed 23/12-2026).
// Nothing a reader or a browser gets may still mention it. Generated pages under docs/ follow their sources in content/
// and are rewritten by scripts/generate-docs.py; CHANGELOG.md is history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROD = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPRING_OVER = /^(\.git|test|CHANGELOG\.md|docs\/(docs|faq|compare|migrate|llms-install\.md|the-long-version\.md))$|(^|\/)node_modules$/;
const SPOR = /connect automatically|nativeMessaging|native[ -]messaging|BROWSER_MCP_NATIVE_HOST|dev\.browsermcp\.pairing|restart now|native-host|native-vaert/i;

function filer(mappe) {
  return readdirSync(mappe, { withFileTypes: true }).flatMap((e) => {
    const sti = join(mappe, e.name);
    if (SPRING_OVER.test(relative(ROD, sti))) return [];
    if (e.isDirectory()) return filer(sti);
    return e.isFile() && /\.(md|html|m?js|json|txt|sh|py|ya?ml|toml)$/.test(e.name) ? [sti] : [];
  });
}

test('no hand-written file mentions the removed native pairing path', () => {
  const alle = filer(ROD);
  for (const skal of ['README.md', 'docs/index.html', 'extension/manifest.json', 'mcp-server/index.js', 'content/browsermcp-faq.md']) {
    assert.ok(alle.includes(join(ROD, skal)), `the search did not reach ${skal}`);
  }
  const fund = alle.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .flatMap((l, i) => (SPOR.test(l) ? [`${relative(ROD, f)}:${i + 1}: ${l.match(SPOR)[0]}`] : [])));
  assert.deepEqual(fund, []);
});
