/**
 * The shared plugin folder `plugins/agent360-browser-mcp/` and the two marketplace files at the repository root.
 *
 * One folder serves three plugin formats:
 *   Claude Code and Anthropic's plugin directory  .claude-plugin/plugin.json + .mcp.json + README.md + LICENSE
 *   Cursor                                         .cursor-plugin/plugin.json + mcp.json (+ .cursor-plugin/marketplace.json at the root)
 *   Agent Plugins 1.0.0 (ChatGPT/Codex and others) plugin.json + mcp.json, ChatGPT's listing under extensions["com.openai"]
 * `/plugin marketplace add agent360dev/browser-mcp` reads .claude-plugin/marketplace.json at the root.
 * 9/12-2026 (merge of main 111dd349 into 1.36): that file is main's (#151) and lists the `browser-mcp` plugin in plugin/, which
 * test/plugin-manifest.test.mjs checks. This folder is the Cursor marketplace's entry and the folder for Anthropic's directory and
 * Agent Plugins; the tests below hold it to its own name and pin, and hold the root Claude marketplace only to the shared field rules.
 *
 * Every rule below comes from the platform's own page, saved 4/12-2026:
 *   Claude   code.claude.com/docs/en/plugins-reference, /plugin-marketplaces; claude.com/docs/plugins/pre-submission-checklist
 *   Cursor   cursor.com/docs/reference/plugins
 *   Agent Plugins  agent-plugins.org/schemas/1.0.0/{plugin,mcp}.schema.json
 *   OpenAI   developers.openai.com plugins/deploy/submission («Manifest fields») and plugin-guidelines («Names»)
 *
 * The version appears in five files. They are raised together by `runbrowsermcpupdate.sh <version> --plugin-pin`, AFTER npm has
 * the release (review F4, 8/12-2026): the marketplaces read this folder on main, and main gets a release candidate before the
 * store and before `npm publish`, so a pin raised with the candidate would name a server npm cannot serve. The release bump
 * (step 1c) therefore leaves the folder alone; test/plugin-pin-efter-npm.test.mjs runs --plugin-pin. Claude's directory blocks
 * `@latest`, so the pin stays exact: the tests below make sure the five files agree and never run ahead of package.json.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync, lstatSync, readdirSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative, sep, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const PLUGIN_DIR = 'plugins/agent360-browser-mcp';
const PKG = '@agent360/browser-mcp';
const read = (rel) => readFileSync(join(root, rel), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));
const inPlugin = (rel) => `${PLUGIN_DIR}/${rel}`;
const packageVersion = () => readJson('mcp-server/package.json').version;

const MANIFESTS = {
  claude: inPlugin('.claude-plugin/plugin.json'),
  cursor: inPlugin('.cursor-plugin/plugin.json'),
  agentPlugins: inPlugin('plugin.json'),
};
const MCP_FILES = { claude: inPlugin('.mcp.json'), agentPlugins: inPlugin('mcp.json') };
const MARKETPLACES = { claude: '.claude-plugin/marketplace.json', cursor: '.cursor-plugin/marketplace.json' };
const VERSIONED = [...Object.values(MANIFESTS), ...Object.values(MCP_FILES)];
const ALL_JSON = [...VERSIONED, ...Object.values(MARKETPLACES)];

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const isHttps = (u) => typeof u === 'string' && /^https:\/\/[^\s/]+\.[^\s/]+/.test(u) && u.length <= 1024;
const keysOutside = (obj, allowed) => Object.keys(obj || {}).filter((k) => !allowed.includes(k));

// A path in a manifest: relative, no `..`, no absolute path, and the file exists inside the plugin folder.
function pluginPath(p, what) {
  assert.equal(typeof p, 'string', `${what} is not a path`);
  assert.ok(!p.startsWith('/') && !/^[A-Za-z]:/.test(p) && !p.split('/').includes('..'),
    `${what} "${p}" must stay inside the plugin folder (no absolute path, no ..)`);
  const abs = join(root, PLUGIN_DIR, ...p.replace(/^\.\//, '').split('/'));
  assert.ok(existsSync(abs) && statSync(abs).isFile(), `${what} "${p}" does not exist in ${PLUGIN_DIR}`);
  return abs;
}

function pngSize(abs) {
  const b = readFileSync(abs);
  assert.ok(b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${abs} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}

// The files that would be committed: tracked plus untracked-but-not-ignored. Ignored files (.DS_Store is in .gitignore)
// never reach GitHub, so the validators never see them. Only the repository's own ignore rules count, not the global
// ignore file of whoever runs the test (core.excludesFile off). Outside a git checkout, walk the folder.
function pluginFiles() {
  const r = spawnSync('git', ['-c', 'core.excludesFile=/dev/null', 'ls-files', '-co', '--exclude-standard', '-z', '--', PLUGIN_DIR],
    { cwd: root, encoding: 'utf8' });
  if (r.status === 0 && r.stdout.length > 0) {
    return [...new Set(r.stdout.split('\0').filter(Boolean))].filter((f) => existsSync(join(root, f))).sort();
  }
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = `${dir}/${name}`;
      if (lstatSync(join(root, rel)).isDirectory()) walk(rel); else out.push(rel);
    }
  };
  walk(PLUGIN_DIR);
  return out.sort();
}

// Words outside fenced code blocks. Claude's directory: «Words inside code blocks don't count» (README too short, Blocks).
function wordsOutsideCode(md) {
  return md.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, ' ').split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

// YAML front matter of a SKILL.md, read the strict way the loaders need it: name and description as one plain line each.
function frontMatter(abs) {
  const m = readFileSync(abs, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  assert.ok(m, `${abs} has no YAML front matter`);
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim();
  }
  return fields;
}

// ── format ───────────────────────────────────────────────────────────────────

test('every plugin and marketplace file is valid JSON in the exact format the release bump writes', () => {
  // Step 1c rewrites each file with JSON.stringify(json, null, 2). A file in any other layout would change on every release,
  // and the dry run, which runs step 1 on a copy, would call every prepared candidate unprepared.
  for (const rel of ALL_JSON) {
    const text = read(rel);
    let parsed;
    assert.doesNotThrow(() => { parsed = JSON.parse(text); }, `${rel} is not valid JSON`);
    assert.equal(text, JSON.stringify(parsed, null, 2) + '\n', `${rel} is not in JSON.stringify(_, null, 2) format`);
  }
});

// ── Claude ───────────────────────────────────────────────────────────────────

test('Claude: manifest, .mcp.json, README and LICENSE pass the directory checks', () => {
  const m = readJson(MANIFESTS.claude);
  // plugins-reference «Fields»: name is required; a missing version, description or author is a validator warning.
  const KNOWN = ['$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license',
    'keywords', 'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled',
    'engines', 'dependencies', 'network', 'userConfig', 'types', 'channels', 'skills', 'commands', 'agents', 'hooks', 'mcpServers',
    'lspServers', 'outputStyles', 'workflows', 'experimental'];
  assert.deepEqual(keysOutside(m, KNOWN), [], 'unknown top-level fields are stripped and reported by claude plugin validate');
  for (const k of ['name', 'version', 'description']) assert.ok(typeof m[k] === 'string' && m[k].length > 0, `${k} is missing`);
  assert.ok(m.author && typeof m.author.name === 'string' && m.author.name, 'author.name is missing');
  assert.deepEqual(keysOutside(m.author, ['name', 'email', 'url']), [], 'author has unknown fields');
  assert.ok(isHttps(m.homepage), 'homepage must be a URL');
  for (const k of ['documentationUrl', 'supportUrl']) if (k in m) assert.ok(isHttps(m[k]), `${k} must be an https:// URL`);
  if ('icon' in m) {
    // «Set icon to the path of an image file inside the plugin»
    const abs = pluginPath(m.icon, 'icon');
    assert.ok(['.png', '.jpg', '.jpeg', '.svg', '.webp', '.gif'].includes(extname(abs).toLowerCase()), `icon ${m.icon} is not an image`);
  }

  // .mcp.json: valid, every local server is command + args (pre-submission-checklist: «.mcp.json can't be parsed», Blocks).
  const mcp = readJson(MCP_FILES.claude);
  assert.deepEqual(Object.keys(mcp), ['mcpServers'], '.mcp.json holds only mcpServers');
  assert.ok(Object.keys(mcp.mcpServers).length > 0, '.mcp.json declares no server');
  for (const [name, s] of Object.entries(mcp.mcpServers)) {
    assert.deepEqual(keysOutside(s, ['command', 'args', 'env']), [], `.mcp.json ${name}: unknown fields`);
    assert.ok(typeof s.command === 'string' && s.command && !/\s/.test(s.command), `.mcp.json ${name}: command must be one executable`);
    assert.ok(Array.isArray(s.args) && s.args.every((a) => typeof a === 'string'), `.mcp.json ${name}: args must be strings`);
  }

  // README of at least 40 words outside code blocks, and a LICENSE (both «Blocks»).
  const readme = inPlugin('README.md');
  assert.ok(existsSync(join(root, readme)), 'README.md is missing in the plugin folder');
  const words = wordsOutsideCode(read(readme));
  assert.ok(words >= 40, `README has ${words} words outside code blocks; the directory needs at least 40`);
  assert.ok(existsSync(join(root, inPlugin('LICENSE'))), 'LICENSE is missing in the plugin folder');
  assert.equal(read(inPlugin('LICENSE')), read('LICENSE'), 'the plugin LICENSE must be a copy of the repository LICENSE');
  assert.equal(m.license, 'MIT', 'license must match the LICENSE file');
});

test('Claude: the marketplace file has the required fields', () => {
  const mk = readJson(MARKETPLACES.claude);
  assert.ok(KEBAB.test(mk.name), 'marketplace name must be kebab-case');
  assert.ok(mk.owner && typeof mk.owner.name === 'string' && mk.owner.name, 'owner.name is required');
  assert.ok(Array.isArray(mk.plugins) && mk.plugins.length > 0, 'plugins must be a non-empty array');
  for (const p of mk.plugins) {
    assert.ok(typeof p.name === 'string' && typeof p.source === 'string', 'each entry needs name and source');
    // plugins-reference: icon/documentationUrl/supportUrl/privacyPolicyUrl/termsOfServiceUrl belong in plugin.json only.
    assert.deepEqual(keysOutside(p, ['name', 'source', 'description', 'version', 'author', 'homepage', 'repository', 'license',
      'keywords', 'category', 'tags', 'strict', 'displayName', 'defaultEnabled']), [], `entry ${p.name}: unknown fields`);
  }
});

// ── Cursor ───────────────────────────────────────────────────────────────────

test('Cursor: manifest and marketplace use only the documented fields', () => {
  const m = readJson(MANIFESTS.cursor);
  assert.deepEqual(keysOutside(m, ['name', 'description', 'version', 'author', 'homepage', 'repository', 'license', 'keywords',
    'logo', 'rules', 'agents', 'skills', 'commands', 'hooks', 'mcpServers', 'variables']), [],
    '.cursor-plugin/plugin.json has a field Cursor does not document');
  assert.ok(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(m.name), 'Cursor name: lowercase kebab-case, alphanumeric at both ends');
  assert.ok(SEMVER.test(m.version), 'Cursor version must be semantic (1.0.0)');
  assert.ok(m.author && m.author.name, 'author.name is required when author is set');
  assert.deepEqual(keysOutside(m.author, ['name', 'email']), [], 'Cursor author takes name and email only');
  // «Logo is committed to the repo and referenced by relative path»; «no .., no absolute paths».
  pluginPath(m.logo, 'logo');

  const mk = readJson(MARKETPLACES.cursor);
  assert.deepEqual(keysOutside(mk, ['name', 'owner', 'plugins', 'metadata']), [], 'Cursor marketplace: unknown top-level field');
  assert.ok(KEBAB.test(mk.name), 'Cursor marketplace name must be kebab-case');
  assert.ok(mk.owner && mk.owner.name, 'Cursor marketplace: owner.name is required');
  assert.deepEqual(keysOutside(mk.owner, ['name', 'email']), [], 'Cursor marketplace owner takes name and email only');
  assert.deepEqual(keysOutside(mk.metadata, ['description', 'version', 'pluginRoot']), [], 'Cursor marketplace metadata: unknown field');
  assert.ok(Array.isArray(mk.plugins) && mk.plugins.length > 0, 'Cursor marketplace: plugins is required');
  const names = mk.plugins.map((p) => p.name);
  assert.equal(new Set(names).size, names.length, 'Cursor marketplace: plugin names must be unique');
  for (const p of mk.plugins) assert.ok(KEBAB.test(p.name), `Cursor marketplace entry ${p.name} must be kebab-case`);
});

// ── Agent Plugins 1.0.0 and ChatGPT ──────────────────────────────────────────

test('Agent Plugins: plugin.json and mcp.json match the 1.0.0 schemas', () => {
  const m = readJson(MANIFESTS.agentPlugins);
  assert.equal(m.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.deepEqual(keysOutside(m, ['$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license',
    'keywords', 'extensions']), [], 'plugin.json: the schema has additionalProperties: false');
  assert.ok(/^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(m.name) && m.name.length <= 64, 'plugin.json: name pattern');
  assert.ok(SEMVER.test(m.version), 'OpenAI: «use an explicit semantic version for submission»');
  assert.deepEqual(keysOutside(m.author, ['name', 'email', 'url']), [], 'plugin.json: author has unknown fields');
  assert.ok(Array.isArray(m.keywords) && m.keywords.every((k) => typeof k === 'string'), 'plugin.json: keywords');
  for (const v of Object.values(m.extensions || {})) assert.ok(v && typeof v === 'object' && !Array.isArray(v), 'extensions values are objects');

  const mcp = readJson(MCP_FILES.agentPlugins);
  assert.equal(mcp.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.deepEqual(keysOutside(mcp, ['$schema', 'mcpServers']), [], 'mcp.json: the schema has additionalProperties: false');
  assert.ok(Object.keys(mcp.mcpServers).length === 1, 'mcp.json: OpenAI reviews one MCP server per plugin');
  for (const [name, s] of Object.entries(mcp.mcpServers)) {
    assert.deepEqual(keysOutside(s, ['type', 'command', 'args', 'env', 'cwd']), [], `mcp.json ${name}: unknown fields`);
    assert.equal(s.type, 'stdio', `mcp.json ${name}: type must be stdio`);
    assert.ok(typeof s.command === 'string' && s.command && !/\s/.test(s.command), `mcp.json ${name}: command is one executable token`);
    assert.ok(Array.isArray(s.args) && s.args.every((a) => typeof a === 'string'), `mcp.json ${name}: args must be strings`);
  }
});

test('ChatGPT: the com.openai block fits the submission limits and points at real files', () => {
  const oa = readJson(MANIFESTS.agentPlugins).extensions['com.openai'];
  const i = oa.interface;
  const LIMITS = { displayName: 30, shortDescription: 30, longDescription: 4000, developerName: 80 };
  for (const [k, n] of Object.entries(LIMITS)) {
    assert.ok(typeof i[k] === 'string' && i[k].length > 0, `interface.${k} is required`);
    assert.ok(i[k].length <= n, `interface.${k} is ${i[k].length} characters (max ${n})`);
  }
  assert.ok(i.category, 'interface.category is required');
  assert.ok(!i.capabilities || (i.capabilities.length <= 20 && i.capabilities.every((c) => c.length <= 120)), 'capabilities');
  const prompts = [].concat(i.defaultPrompt || []);
  assert.ok(prompts.length <= 3 && new Set(prompts).size === prompts.length && prompts.every((p) => p.length <= 128),
    'defaultPrompt: at most 3, unique, at most 128 characters each');
  assert.ok(!prompts.some((p) => /(^|\s)@\w/.test(p)), 'defaultPrompt: no @mentions');
  for (const k of ['websiteURL', 'supportURL']) assert.ok(isHttps(i[k]), `interface.${k} must be an https URL`);
  for (const k of ['composerIcon', 'logo']) {
    assert.ok(i[k].startsWith('./'), `interface.${k} must start with ./`);
    const { w, h, bytes } = pngSize(pluginPath(i[k], `interface.${k}`));
    assert.ok(w === h && w >= 48 && bytes <= 5 * 1024 * 1024, `interface.${k}: ${w}x${h}, must be square, at least 48 px`);
  }
  assert.ok(oa.onboardingSkill.startsWith('./'), 'onboardingSkill must start with ./');
  pluginPath(oa.onboardingSkill, 'onboardingSkill');
  for (const k of ['apps', 'hooks']) assert.ok(!(k in oa), `extensions.com.openai.${k} cannot be submitted`);
});

test('the bundled skill has the front matter Claude Code, Cursor and Agent Plugins load', () => {
  const dir = join(root, PLUGIN_DIR, 'skills');
  const skills = existsSync(dir) ? readdirSync(dir).filter((d) => statSync(join(dir, d)).isDirectory()) : [];
  assert.ok(skills.length > 0, 'no skills found - the onboarding skill is missing');
  for (const name of skills) {
    const abs = join(dir, name, 'SKILL.md');
    assert.ok(existsSync(abs), `skills/${name}/SKILL.md is missing (exact spelling is required)`);
    const fm = frontMatter(abs);
    assert.equal(fm.name, name, `skills/${name}: name must match the folder`);
    assert.ok(KEBAB.test(fm.name), `skills/${name}: name must be kebab-case`);
    // Claude: «description as a single text value, not a list». A plain YAML scalar must not contain ": " or " #".
    assert.ok(fm.description && !/^[-[{>|'"!&*%@`]/.test(fm.description) && !/: | #/.test(fm.description),
      `skills/${name}: description must be one plain line of text`);
  }
});

// ── names ────────────────────────────────────────────────────────────────────

test('names: one kebab-case identifier everywhere, not reserved, and no «MCP» in the ChatGPT display name', () => {
  // The root Claude marketplace lists main's own plugin (plugin/, test/plugin-manifest.test.mjs), so only the Cursor marketplace names this folder.
  const names = [
    ...Object.values(MANIFESTS).map((f) => readJson(f).name),
    ...readJson(MARKETPLACES.cursor).plugins.map((p) => p.name),
  ];
  assert.equal(new Set(names).size, 1, `the plugin has different names: ${[...new Set(names)].join(', ')}`);
  const [name] = names;
  assert.ok(KEBAB.test(name) && name.length <= 64, `${name} must be kebab-case, at most 64 characters`);
  // plugins-reference «name»: these prefixes and whole words are errors or warnings in claude plugin validate;
  // pre-submission-checklist: a reserved word as the whole name blocks.
  assert.ok(!/^(claude|anthropic|anthropics|cc-plugin)-/.test(name), `${name} starts with a prefix reserved for Anthropic`);
  assert.ok(!/(^|-)(claude|anthropic|anthropics)(-|$)/.test(name), `${name} reads as one of Anthropic's own plugins`);
  assert.ok(!['claude', 'anthropic', 'official', 'plugin', 'mcp', 'test'].includes(name), `${name} is a reserved word`);
  for (const f of Object.values(MARKETPLACES)) {
    const mk = readJson(f).name;
    assert.ok(!/^(claude|anthropic)/.test(mk) && !/official/.test(mk), `marketplace name ${mk} reads as Anthropic's own`);
  }
  // OpenAI plugin-guidelines «Names»: «Do not append "MCP," "MCP Server," or "Plugin" to a company or product name.»
  const shown = readJson(MANIFESTS.agentPlugins).extensions['com.openai'].interface.displayName;
  assert.ok(!/\bmcp\b|\bplugin\b/i.test(shown), `ChatGPT displayName "${shown}" must not contain MCP or Plugin`);
  // pre-submission-checklist: displayName and author.name in one writing system, no look-alike or invisible characters.
  const claude = readJson(MANIFESTS.claude);
  for (const v of [claude.displayName, claude.author.name]) assert.ok(/^[\x20-\x7e]+$/.test(v), `"${v}" must be plain ASCII`);
});

// ── the npx launcher and the version ─────────────────────────────────────────

test('every npx launcher is pinned to an exact version - no @latest, no range', () => {
  // pre-submission-checklist: «Pin every package that a launcher runs to an exact version … not a range or @latest» (Blocks).
  for (const rel of Object.values(MCP_FILES)) {
    for (const [name, s] of Object.entries(readJson(rel).mcpServers)) {
      assert.equal(s.command, 'npx', `${rel} ${name}: expected the npx launcher`);
      const spec = s.args.find((a) => !a.startsWith('-'));
      assert.ok(spec, `${rel} ${name}: no package in args`);
      const at = spec.lastIndexOf('@');
      assert.ok(at > 0, `${rel} ${name}: "${spec}" has no version`);
      assert.equal(spec.slice(0, at), PKG, `${rel} ${name}: runs ${spec.slice(0, at)}, not ${PKG}`);
      assert.match(spec.slice(at + 1), SEMVER, `${rel} ${name}: "${spec}" is not pinned to an exact version`);
      assert.ok(s.args.includes('-y'), `${rel} ${name}: without -y, npx stops to ask before the first download`);
    }
  }
  // «don't include a package-manager configuration file that sets a registry» with a launcher (Blocks).
  for (const f of pluginFiles()) {
    assert.ok(!['.npmrc', 'bunfig.toml', 'uv.toml', '.yarnrc', '.yarnrc.yml'].includes(basename(f)), `${f}: package-manager config next to a launcher`);
  }
  // The by-hand route in the README. The ChatGPT desktop app's form has two fields, «Command to launch» and «Arguments»
  // (measured in Codex.app 5/12); the whole line in the first would start a program named «npx @agent360/…», and nothing runs.
  const readme = read(inPlugin('README.md')).replace(/\s+/g, ' ');
  assert.match(readme, /\*\*Command to launch\*\* to `npx` and \*\*Arguments\*\* to `@agent360\/browser-mcp@<version>`/,
    'README: the by-hand route must set Command to launch to npx and Arguments to the pinned package');
});

test('the plugin versions and the pinned server agree with each other and never run ahead of mcp-server/package.json', () => {
  // The pin may LAG package.json: between the merge of a release candidate and `npm publish` it names the last published release.
  // It may never be AHEAD: it would name a release this commit does not have, and one npm may not have either.
  const v = packageVersion();
  const naevnt = new Map();
  for (const rel of Object.values(MANIFESTS)) naevnt.set(rel, readJson(rel).version);
  for (const rel of Object.values(MCP_FILES)) {
    for (const [name, s] of Object.entries(readJson(rel).mcpServers)) {
      const spec = s.args.find((a) => a.startsWith(`${PKG}@`));
      assert.ok(spec, `${rel} ${name} starts ${s.args.join(' ')}, not ${PKG}@<version>`);
      naevnt.set(`${rel} ${name}`, spec.slice(PKG.length + 1));
    }
  }
  assert.equal(new Set(naevnt.values()).size, 1, `the five files name different releases: ${JSON.stringify([...naevnt])}`);
  const [pinnet] = naevnt.values();
  const tal = (x) => x.split('.').map(Number);
  const [a, b] = [tal(pinnet), tal(v)];
  const foran = a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
  assert.ok(!foran, `the plugin names ${pinnet}, ahead of mcp-server/package.json (${v}) - raise it with --plugin-pin after npm has the release`);
});

test('the release bump (step 1) leaves the plugin folder alone - the pin is raised after npm, not with the candidate', { skip: process.platform === 'win32' && 'runbrowsermcpupdate.sh runs on macOS/Linux only' }, () => {
  // Runs the script's own step 1c (the JSON_FILES line and the atomic node block) on a copy of the files - the five plugin files
  // included, whatever JSON_FILES says, so a bump that reaches them by any route shows up as a changed byte.
  const script = read('.internal/runbrowsermcpupdate.sh');
  const listLine = script.match(/^JSON_FILES="[^"]+"$/m);
  assert.ok(listLine, 'JSON_FILES was not found in .internal/runbrowsermcpupdate.sh');
  const listed = listLine[0].slice('JSON_FILES="'.length, -1).split(/\s+/);
  for (const rel of VERSIONED) assert.ok(!listed.includes(rel), `${rel} is in JSON_FILES - a release candidate would raise the pin before npm has the release (review F4)`);
  const from = script.indexOf('run node -e "', script.indexOf('say "bump .version'));
  const to = script.indexOf('\n"\n', from);
  assert.ok(from > 0 && to > from, 'the bump block was not found in .internal/runbrowsermcpupdate.sh');
  const block = script.slice(from, to + 2);

  const NEW = '98.76.54';
  const tmp = mkdtempSync(join(tmpdir(), 'plugin-bump-'));
  try {
    for (const rel of new Set([...listed, ...VERSIONED])) {
      mkdirSync(join(tmp, dirname(rel)), { recursive: true });
      copyFileSync(join(root, rel), join(tmp, rel));
    }
    const r = spawnSync('bash', ['-c', `set -euo pipefail
      run() { "$@"; }
      node() { "$NODE_BIN" "$@"; }
      NEW_VERSION='${NEW}'
      ${listLine[0]}
      ${block}`], { cwd: tmp, encoding: 'utf8', env: { ...process.env, NODE_BIN: process.execPath } });
    assert.equal(r.status, 0, `the bump block failed: ${r.stderr}`);
    assert.equal(JSON.parse(readFileSync(join(tmp, 'mcp-server/package.json'), 'utf8')).version, NEW, 'the bump did not move package.json - the test measures nothing');
    for (const rel of VERSIONED) {
      assert.equal(readFileSync(join(tmp, rel), 'utf8'), read(rel), `${rel} changed in the release bump - the pin would run ahead of npm`);
    }
    // gemini-extension.json runs @latest on purpose; the pin rewrite must not touch it.
    const latest = (rel) => JSON.stringify(JSON.parse(readFileSync(rel, 'utf8')).mcpServers);
    assert.equal(latest(join(tmp, 'gemini-extension.json')), latest(join(root, 'gemini-extension.json')),
      'the bump rewrote an @latest launcher outside the plugin folder');
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// ── marketplaces, links and files ────────────────────────────────────────────

test('the marketplace sources resolve to this plugin folder', () => {
  const claude = readJson(MARKETPLACES.claude).plugins;
  for (const p of claude) {
    // plugin-marketplaces: a relative source is written from the marketplace root with ./ and may not contain ..
    assert.ok(p.source.startsWith('./') && !p.source.split('/').includes('..'), `Claude source "${p.source}" must start with ./ and stay inside`);
    const dir = resolve(root, p.source);
    assert.ok(existsSync(join(dir, '.claude-plugin/plugin.json')), `Claude source "${p.source}" has no .claude-plugin/plugin.json`);
    assert.equal(readJson(relative(root, join(dir, '.claude-plugin/plugin.json')).split(sep).join('/')).name, p.name,
      `Claude entry ${p.name} points at a plugin with another name`);
  }
  const mk = readJson(MARKETPLACES.cursor);
  const prefix = (mk.metadata && mk.metadata.pluginRoot) || '';
  for (const p of mk.plugins) {
    const src = typeof p.source === 'string' ? p.source : p.source.path;
    assert.ok(!src.startsWith('/') && !src.split('/').includes('..'), `Cursor source "${src}" must be relative, without ..`);
    const dir = resolve(root, prefix, src);
    assert.ok(existsSync(join(dir, '.cursor-plugin/plugin.json')), `Cursor source "${src}" has no .cursor-plugin/plugin.json`);
    assert.equal(JSON.parse(readFileSync(join(dir, '.cursor-plugin/plugin.json'), 'utf8')).name, p.name,
      `Cursor entry ${p.name} points at a plugin with another name`);
  }
  assert.ok(mk.plugins.some((p) => resolve(root, prefix, typeof p.source === 'string' ? p.source : p.source.path) === join(root, PLUGIN_DIR)),
    `no Cursor entry points at ${PLUGIN_DIR}`);
});

test('every GitHub link names the agent360dev organisation', () => {
  // The organisation was renamed from Agent360dk; the old name only redirects, and anyone could register it again.
  const files = [...pluginFiles(), ...Object.values(MARKETPLACES)].filter((f) => !['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(extname(f)));
  let links = 0;
  for (const rel of files) {
    const text = read(rel);
    assert.ok(!/agent360dk/i.test(text), `${rel} names the old organisation Agent360dk`);
    for (const m of text.matchAll(/github(?:usercontent)?\.com\/([^/\s"')\]]+)/gi)) {
      links++;
      assert.equal(m[1], 'agent360dev', `${rel}: ${m[0]} - expected github.com/agent360dev`);
    }
    for (const m of text.matchAll(/^\s*claude plugin marketplace add (\S+)/gm)) assert.equal(m[1], 'agent360dev/browser-mcp', `${rel}: ${m[0]}`);
  }
  assert.ok(links >= 3, `only ${links} GitHub links found - the scan measures nothing`);
});

test('the plugin folder stays inside the directory\'s file limits', () => {
  const files = pluginFiles();
  assert.ok(files.length > 5, `only ${files.length} files found in ${PLUGIN_DIR} - the listing measures nothing`);
  // pre-submission-checklist: at most 512 files; every non-image file under 256 KiB (we hold images to it too).
  assert.ok(files.length <= 512, `${files.length} files in the plugin folder (max 512)`);
  const lower = new Map();
  for (const rel of files) {
    const abs = join(root, rel);
    const st = lstatSync(abs);
    assert.ok(!st.isSymbolicLink(), `${rel} is a symbolic link - commit the file itself`);
    assert.ok(st.size < 256 * 1024, `${rel} is ${st.size} bytes (each file must be under 256 KiB)`);
    const name = basename(rel);
    assert.ok(!['.DS_Store', 'Thumbs.db', 'desktop.ini'].includes(name) && !rel.split('/').includes('__MACOSX'), `${rel} is a system file`);
    assert.ok(!/[:<>"|?*]/.test(rel) && !/[. ]$/.test(name), `${rel}: not a valid file name on Windows`);
    const key = rel.toLowerCase();
    assert.ok(!lower.has(key), `${rel} and ${lower.get(key)} differ only by capitalization`);
    lower.set(key, rel);
    const ext = extname(rel).toLowerCase();
    const binary = readFileSync(abs).includes(0);
    assert.ok(!binary || ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext), `${rel}: only text and PNG/JPEG/GIF/WebP images are inspected`);
  }
});

test('the assets exist with the stated sizes and are copies of the brand files', () => {
  const logo = pngSize(join(root, inPlugin('assets/logo.png')));
  assert.deepEqual([logo.w, logo.h], [400, 400], 'assets/logo.png must be 400x400');
  const icon = pngSize(join(root, inPlugin('assets/icon.png')));
  assert.deepEqual([icon.w, icon.h], [128, 128], 'assets/icon.png must be 128x128');
  const svg = read(inPlugin('assets/logo.svg'));
  assert.match(svg, /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/, 'assets/logo.svg is not an SVG');
  assert.doesNotMatch(svg, /<script|href="(https?:)?\/\//i, 'assets/logo.svg must not load anything');
  // Copies, so the listings show the same logo as the site and the Chrome Web Store. A new logo has to be copied here too.
  const same = (a, b) => readFileSync(join(root, a)).equals(readFileSync(join(root, b)));
  assert.ok(same(inPlugin('assets/logo.svg'), 'docs/logo.svg'), 'assets/logo.svg differs from docs/logo.svg');
  assert.ok(same(inPlugin('assets/logo.png'), 'docs/logo-400.png'), 'assets/logo.png differs from docs/logo-400.png');
  assert.ok(same(inPlugin('assets/icon.png'), 'extension/icons/icon-128.png'), 'assets/icon.png differs from extension/icons/icon-128.png');
});
