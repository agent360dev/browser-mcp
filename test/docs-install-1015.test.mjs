import { legacy } from './docs-install-1015-common.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = f => readFileSync(join(root, f), 'utf8');
const clients = ['claude-code', 'cursor', 'vscode', 'zcode'];
const source = client => read(`content/browsermcp-docs-install-${client}.md`);
const page = client => read(`docs/docs/install-${client}/index.html`);
const section = (text, heading) => {
  const start = text.indexOf(heading);
  assert.ok(start >= 0, `Missing section: ${heading}`);
  return text.slice(start).split(/\n(?=#{1,3} )/).slice(0, 1).join('');
};

test('014-S11: long version links to the existing README Install heading', () => {
  assert.match(read('README.md'), /^## Install\s*$/m);
  for (const file of ['content/the-long-version.md', 'docs/the-long-version.md']) {
    assert.match(read(file), /README\.md#install\)/);
    assert.doesNotMatch(read(file), /README\.md#the-whole-thing-in-four-steps/);
  }
});

for (const client of clients) {
  test(`fund 3: ${client} ZIP instructions do not promise an npm-free server or send ZIP users through npx install`, () => {
    for (const text of [source(client), page(client)]) {
      assert.doesNotMatch(text, /No npm\?/i);
      assert.match(text, /server still (?:needs|requires) (?:Node\.js and )?npm/i);
    }
    const zip = section(source(client), '### Manual extension zip');
    assert.match(zip, /chrome:\/\/extensions/);
    assert.match(zip, /Developer mode/);
    assert.match(zip, /Load unpacked/);
    assert.match(zip, /unzipped folder/);
    assert.doesNotMatch(zip, /\]\(#unpacked-install|npx\s+@agent360\/browser-mcp(?:@latest)?\s+install/);
  });
}
test('fund 3: long version ZIP route explicitly describes the extension only', () => {
  for (const file of ['content/the-long-version.md', 'docs/the-long-version.md']) {
    const text = read(file);
    assert.doesNotMatch(text, /\(no npm\)|don't want to use npm/i);
    assert.match(text, /server still (?:needs|requires) (?:Node\.js and )?npm/i);
    const zip = section(text, '### Alternative: Manual extension zip');
    assert.match(zip, /chrome:\/\/extensions/);
    assert.match(zip, /Load unpacked/);
    assert.doesNotMatch(zip, /Follow the unpacked install above/);
  }
});

test('fund 4: Codex overview and detailed numbered steps both put extension before server', () => {
  for (const text of [source('codex'), page('codex')]) {
    const plain = text.replace(/<[^>]*>/g, '');
    const overview = [...plain.matchAll(/([1-4]) - (Install the Chrome extension|Add the MCP server to Codex|Restart your Codex session|Say this, to check it worked)/g)];
    assert.deepEqual(overview.map(m => Number(m[1])), [1, 2, 3, 4]);
    const detailed = [...plain.matchAll(/Step ([1-3]): ([^\n]+)/g)];
    assert.deepEqual(detailed.map(m => Number(m[1])), [1, 2, 3]);
    assert.match(detailed[0][2], /extension/i);
    assert.match(detailed[1][2], /MCP server/i);
    assert.match(detailed[2][2], /Restart/i);
  }
});

test('014-S23: Claude Code server step does not repeat the optional unpacked installer', () => {
  const step = section(source('claude-code'), '### Step 2 -');
  assert.doesNotMatch(step, /npx\s+@agent360\/browser-mcp(?:@latest)?\s+install/);
  assert.match(section(source('claude-code'), '### Unpacked install'), /npx\s+@agent360\/browser-mcp(?:@latest)?\s+install/);
});

// Old public headings from 07fe4393 and 90655c1d. Test every documented old name,
// including file-download and reload steps, not just one hand-picked fragment.

for (const [client, names] of Object.entries(legacy)) {
  test(`014-S24: ${client} preserves old public anchors, uniquely and next to the relevant heading`, () => {
    const html = page(client);
    for (const name of [...names, ...(client === 'codex' ? [] : ['no-developer-mode-chrome-web-store', 'no-npm-manual-zip-download'])]) {
      const occurrences = [...html.matchAll(new RegExp(` id="${name}"`, 'g'))];
      assert.equal(occurrences.length, 1, `${client}: #${name}`);
      const after = html.slice(html.lastIndexOf('<', occurrences[0].index));
      const heading = after.match(/<h3[^>]*>([^<]+)<\/h3>/)?.[1];
      assert.ok(heading, `${name}: must precede a heading`);
      if (/server/.test(name)) assert.match(heading, /server/i, name);
      else if (/no-npm/.test(name)) assert.match(heading, /zip/i, name);
      else if (/reload|enabled|start-the-server/.test(name)) assert.match(heading, /reload|enabled|start the server/i, name);
      else if (/files|installer|load-the-extension-in-chrome/.test(name)) assert.match(heading, /Unpacked install/i, name);
      else assert.match(heading, /extension/i, name);
    }
  });
}

test('fund 5: get-started has no unversioned package command', () => {
  const text = read('plugins/agent360-browser-mcp/skills/get-started/SKILL.md');
  for (const match of text.matchAll(/npx\s+(?:-y\s+)?(@agent360\/browser-mcp\S*)/g)) {
    assert.equal(match[1], pinnedPackage());
  }
});
test('fund 6: ZCode instructions address ZCode; OpenCode is only an explicitly qualified import source', () => {
  const text = source('zcode');
  const paragraphs = text.split(/\n\s*\n/).filter(p => /OpenCode/i.test(p));
  assert.equal(paragraphs.length, 1);
  assert.match(paragraphs[0], /^ZCode also advertises auto-detection/);
  assert.match(paragraphs[0], /not in OpenCode/);
  assert.match(text, /Open ZCode →/);
  assert.match(text, /Paste this to your ZCode agent/);
});
test('fund 7: Jesper AI link belongs in Also by Agent360, outside License and Privacy', () => {
  assert.match(section(read('README.md'), '## Also by Agent360'), /\[Jesper AI\]\(https:\/\/jesperai\.com\)/);
});
test('fund 7: get-started gives the missing-server path with the plugin pin and skip-extension, preserving the active-plugin shortcut', () => {
  const text = read('plugins/agent360-browser-mcp/skills/get-started/SKILL.md');
  assert.match(text, /If the plugin is active or the server is already registered/);
  assert.ok(text.includes(`npx -y ${pinnedPackage()} install --skip-extension`));
  assert.match(text, /restart/i);
  assert.match(text, /https:\/\/browsermcp.dev\/#install/);
});

function pinnedPackage() {
  const config = JSON.parse(read('plugins/agent360-browser-mcp/.mcp.json'));
  const pkg = config.mcpServers['browser-mcp'].args.find(a => a.startsWith('@agent360/browser-mcp@'));
  assert.match(pkg, /^@agent360\/browser-mcp@\d+\.\d+\.\d+$/);
  return pkg;
}
for (const folder of ['extension', 'mcp-server/extension']) {
  test(`${folder}: every popup package command uses @latest, including the fallback installer`, () => {
    const html = read(`${folder}/popup.html`);
    const commands = [...html.matchAll(/<code[^>]*>([^<]*npx[^<]*)<\/code>/g)].map(m => m[1]);
    assert.equal(commands.length, 3);
    assert.ok(commands.includes('npx @agent360/browser-mcp@latest install --skip-extension'));
    for (const command of commands) assert.match(command, /npx @agent360\/browser-mcp@latest(?: |$)/);
  });
}
