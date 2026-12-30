/**
 * Part 8.2b: the claims 8.2 corrected on the comparison pages are gone everywhere else a user or an agent reads.
 * Reads local files only. Point BROWSER_MCP_REPO_ROOT at another source tree to see it fail there.
 *
 * Skipped on purpose: test/ (quotes the old wording) and CHANGELOG.md (history).
 * Still standing on purpose: the two README telemetry cells (owner: true as they are).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.env.BROWSER_MCP_REPO_ROOT || dirname(dirname(fileURLToPath(import.meta.url))));

const OLD = [
  /opt-in --extension\. default is a browser it launches/,
  /your chrome via their extension(?! or (over )?--cdp-endpoint)/,
  /yes, in extension mode(?! or over --cdp-endpoint)/,
  /through its extension \(--extension\)(?!, or with --cdp-endpoint)/,
  /drives the browser you are already signed into(?!, and can attach)/,
  /optional, via --remote-debugging-port/,
  /nothing here competes with it/,
  /about 30 seconds idle(?! \(chrome docs)/,
  /ranked above us/,
  /this page exists because of it/,
  /attach to a chrome you started with --remote-debugging-port/,
  /start chrome that way every time/,
  /see what the page shows/,
  /downloads measure installs/,
  /keep re-fetching/,
  /python agent stacks/,
  /cloud offering if you are in python/,
  /agent framework rather than/,
  /optional cloud browser/,
  /2fa-trusted device/,
  /(?<!start by )change one line in your config\. if your prompts/,
  /one debugger per tab/,
  /two fight over it/,
  /closest equivalent/,
  /python agent framework/,
  /extension mode, and browser mcp does nothing else/,
  /attach to running chrome via opt-in --browser-url/,
  /network, the protocol itself/,
  /where the field beats us on size/,
  /your own session via their extension(?! or --cdp-endpoint)/,
  /reachable in extension mode(?! or over --cdp-endpoint)/,
  /can get in each other's way/,
  /tolerance for bots/,
  /via their chrome extension(?! or --cdp-endpoint)/,
  /works on a site that blocks automation/,
  /works on sites that would block/,
  /browser mcp works because it is your browser/,
  /a bot-detection layer that headless browsers trip/,
];

const FIRST = "Browser MCP by Agent360 lets your AI agent work in the Chrome you're already signed into.";

const SKIP = new Set(['.git', 'node_modules', 'test', 'CHANGELOG.md', 'chrome']);
function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    // .sv-*: other tests' short-lived copies of the repo (follow-formular, udgivelse-isolation). They can vanish while this one reads.
    if (SKIP.has(e.name) || e.name.startsWith('.sv-') || e.isSymbolicLink()) continue;
    const path = join(dir, e.name);
    if (e.isDirectory()) yield* files(path);
    else if (/\.(md|html|txt|json|xml|js|mjs|py|ya?ml)$/.test(e.name)) yield path;
  }
}

// What a reader sees: no tags, no Markdown marks, one space. Tag attributes (meta descriptions) are kept.
const visible = (raw) => raw
  .replace(/<meta\s[^>]*?content="([^"]*)"[^>]*>/gi, ' $1 ')
  .replace(/<\/?[a-zA-Z][^<>]*>/g, '')
  .replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[`*]/g, '')
  .replace(/\s+/g, ' ')
  .toLowerCase();

test('none of the corrected claims is left anywhere a user or an agent reads', () => {
  const hits = [];
  let read = 0;
  for (const path of files(root)) {
    const text = visible(readFileSync(path, 'utf8'));
    read++;
    const name = relative(root, path);
    for (const old of OLD) if (old.test(text)) hits.push(`${name}: ${old.source}`);
  }
  assert.ok(read > 100, `only ${read} files read`);
  assert.deepEqual(hits, []);
});

test('README.md and mcp-server/README.md are identical and open with the same first sentence as before', () => {
  const [a, b] = ['README.md', 'mcp-server/README.md'].map((f) => readFileSync(join(root, f), 'utf8'));
  assert.equal(a, b);
  assert.ok(a.includes(FIRST), 'the first sentence of the README is changed');
});
