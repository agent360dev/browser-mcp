// M09 is not ready: the published site must contain no follow forms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const workspace = fileURLToPath(new URL('..', import.meta.url));
const root = process.env.SITE_ROOT || workspace;
const read = (path) => readFileSync(join(root, path), 'utf8');
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
function assertNoForms(dir) {
  for (const path of files(dir)) {
    assert.doesNotMatch(readFileSync(path, 'utf8'), /<form|\[MODTAGER\]|<!--\/?follow-form\b/i, path);
  }
}
function fixture() {
  // Keep all writes in this worktree; git tag reads inherit its repository.
  const dir = mkdtempSync(join(workspace, '.sv-follow-'));
  for (const name of ['docs', 'content', 'scripts', 'extension']) cpSync(join(root, name), join(dir, name), { recursive: true });
  mkdirSync(join(dir, 'mcp-server'));
  cpSync(join(root, 'mcp-server/tools.js'), join(dir, 'mcp-server/tools.js'));
  for (const name of ['README.md', 'llms-install.md', 'CHANGELOG.md']) cpSync(join(root, name), join(dir, name));
  return dir;
}
function python(dir, script) {
  return spawnSync('python3', [join(dir, 'scripts', script)], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
}

for (const [label, pattern] of [
  ['form elements', /<form/i],
  ['recipient placeholders', /\[MODTAGER\]/],
  ['follow form markers', /<!--\/?follow-form\b/i],
]) {
  test(`all of docs/ is free of ${label}`, () => {
    const found = files(join(root, 'docs')).filter((path) => pattern.test(readFileSync(path, 'utf8')));
    assert.deepEqual(found, [], `Unexpected ${label}: ${found.join(', ')}`);
  });
}

test('the generator disables every insertion path and accepts guides without four steps', () => {
  const dir = fixture();
  try {
    for (const name of readdirSync(join(dir, 'content')).filter((name) => /^browsermcp-docs-install-.*\.md$/.test(name))) {
      const path = join(dir, 'content', name);
      writeFileSync(path, readFileSync(path, 'utf8').replace(/four steps/gi, 'Setup'));
    }
    const home = join(dir, 'docs/index.html');
    writeFileSync(home, readFileSync(home, 'utf8').replace('</body>',
      '<!--follow-form source="browsermcp.dev"--><form>old form</form><!--/follow-form--></body>'));
    const result = python(dir, 'generate-docs.py');
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assertNoForms(join(dir, 'docs'));
    for (const path of files(join(dir, 'docs')).filter((path) => path.endsWith('.html'))) {
      assert.doesNotMatch(readFileSync(path, 'utf8'), /class="(?:sitefoot|follow-inline|follow-foot)"/, path);
    }
    assert.match(read('scripts/generate-docs.py'), /FOLLOW_FORM_ENABLED\s*=\s*False/);
    assert.match(read('scripts/generate-docs.py'), /M09/);
    assert.match(read('content/follow-form.html'), /<form\b/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the docs gate is green and rejects forms, markers, and placeholders anywhere in HTML', () => {
  const result = python(root, 'check-docs.py');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const dir = fixture();
  try {
    const baseline = python(dir, 'check-docs.py');
    assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
    const path = join(dir, 'docs/index.html');
    const original = readFileSync(path, 'utf8');
    for (const [insertion, message] of [
      ['<form action="https://example.com/"></form>', 'follow forms are disabled until M09'],
      ['<!--follow-form-->', 'follow form marker'],
      ['<!--follow-form source="browsermcp.dev"--><!--/follow-form-->', 'follow form marker'],
      ['[MODTAGER]', '[MODTAGER]'],
    ]) {
      writeFileSync(path, original.replace('</body>', insertion + '</body>'));
      const rejected = python(dir, 'check-docs.py');
      assert.equal(rejected.status, 1, insertion);
      assert.ok(rejected.stdout.includes(message), rejected.stdout + rejected.stderr);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the docs gate allows the shared landing page script and keeps response pages private', () => {
  const dir = fixture();
  try {
    for (const [page, insertion, message] of [
      ['follow/index.html', '<script>1</script>', 'unexpected script'],
      ['welcome/index.html', '<script src="https://example.com/other.js"></script>', 'unexpected script'],
      ['follow/sent/index.html', '<script>1</script>', 'unexpected script'],
      ['follow/error/index.html', '<script>document.cookie="a=1"</script>', 'sets a cookie'],
    ]) {
      const path = join(dir, 'docs', page);
      const original = readFileSync(path, 'utf8');
      writeFileSync(path, original.replace('</body>', insertion + '</body>'));
      const rejected = python(dir, 'check-docs.py');
      assert.equal(rejected.status, 1);
      assert.ok(rejected.stdout.includes(message), rejected.stdout + rejected.stderr);
      writeFileSync(path, original);
    }
    const path = join(dir, 'docs/follow/sent/index.html');
    writeFileSync(path, readFileSync(path, 'utf8').replace('name="robots" content="noindex,follow"', 'name="robots" content="follow"'));
    const rejected = python(dir, 'check-docs.py');
    assert.equal(rejected.status, 1);
    assert.match(rejected.stdout, /not noindex/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
