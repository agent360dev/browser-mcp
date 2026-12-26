import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach } from 'node:test';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
export function assertCopies() {
  const list = dir => readdirSync(dir, {withFileTypes: true}).flatMap(e =>
    e.isDirectory() ? list(join(dir, e.name)).map(p => e.name + '/' + p) : [e.name]).sort();
  const first = join(root, 'extension'), second = join(root, 'mcp-server/extension');
  const files = list(first);
  assert.ok(files.length >= 10, 'Expected the entire extension');
  assert.deepEqual(files, list(second), 'Both extension trees must contain exactly the same files');
  for (const file of files) assert.ok(readFileSync(join(first, file)).equals(readFileSync(join(second, file))),
    `Extension copies differ byte for byte: ${file}`);
}
// Applies to every test, including neighbors when loaded with node --import.
beforeEach(assertCopies);
export const legacy = {
  'claude-code': ['step-1-register-the-mcp-server-with-claude-code', 'step-2-load-the-extension-in-chrome', 'step-2-add-the-extension-from-the-chrome-web-store'],
  cursor: ['step-1-run-the-installer-gets-the-chrome-extension-onto-disk', 'step-1-point-cursor-at-the-mcp-server', 'step-2-point-cursor-at-the-mcp-server', 'step-2-add-the-extension-from-the-chrome-web-store', 'step-3-load-the-extension-in-chrome', 'step-4-reload-cursor'],
  vscode: ['step-1-install-the-chrome-extension-files', 'step-1-register-the-mcp-server-with-vs-code', 'step-2-add-the-extension-from-the-chrome-web-store', 'step-3-load-the-extension-in-chrome', 'step-4-start-the-server-and-switch-to-agent-mode'],
  zcode: ['step-1-get-the-extension-files', 'step-1-add-the-mcp-server-in-zcode', 'step-2-add-the-extension-from-the-chrome-web-store', 'step-3-load-the-extension-in-chrome', 'step-4-confirm-its-enabled-and-reload-zcode'],
  codex: ['step-1-add-the-mcp-server-to-codex', 'step-2-load-the-chrome-extension-one-time'],
};
export function anchorTarget(client, name) {
  if (name === 'no-npm-manual-zip-download') return 'manual-extension-zip';
  if (/reload|enabled|start-the-server/.test(name)) return name.replace('step-4-', 'step-3-');
  if (/server/.test(name)) return name.replace('step-1-', 'step-2-');
  if (/files|installer|load-the-extension-in-chrome/.test(name)) return 'unpacked-install-developer-mode';
  return client === 'codex' ? 'step-1-load-the-chrome-extension-one-time' : 'step-1-add-the-extension-from-the-chrome-web-store';
}
export const anchorCases = Object.entries(legacy).flatMap(([client, names]) =>
  [...names, ...(client === 'codex' ? [] : ['no-developer-mode-chrome-web-store', 'no-npm-manual-zip-download'])]
    .map(name => ({client, name, target: anchorTarget(client, name)})));
