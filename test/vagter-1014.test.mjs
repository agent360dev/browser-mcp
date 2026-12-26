import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
const root = fileURLToPath(new URL('../', import.meta.url));
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('F5: scale accepts the entire documented interval and rejects values outside it', () => {
  const source = read('scripts/flow-isoleret.mjs');
  const block = source.slice(source.indexOf('const DSF_TEKST ='), source.indexOf('/** Finder Chrome'));
  assert.ok(block.includes('process.exit'), 'validation block must be executable');
  const rejects = value => {
    try {
      vm.runInNewContext(block, { process: { env: { BMCP_ISOLERET_DSF: value }, exit: code => { throw code; } }, console: { error() {} } });
      return false;
    } catch (e) { assert.equal(e, 2); return true; }
  };
  for (const value of [undefined, '1', '1.25', '2', '3.99', '4', '4.000']) assert.equal(rejects(value), false, String(value));
  for (const value of ['4.1', '4.5', '4.9', '5', '0.99', '-1', '', 'NaN', 'Infinity', '2x', ' 2']) assert.equal(rejects(value), true, `must reject ${JSON.stringify(value)}`);
});

test('F6: local client guide counts the current tools; candidate instructions name the candidate', () => {
  const tools = [...read('mcp-server/tools.js').matchAll(/name: 'browser_[a-z_]+'/g)].length;
  const guide = read('scripts/klienter-lokalt/README.md');
  assert.equal(Number(/Expect (\d+) tools in Cursor/.exec(guide)?.[1]), tools);
});

test('F6: candidate instructions name the current candidate server', () => {
  const version = JSON.parse(read('mcp-server/package.json')).version.split('.').slice(0, 2).join('.');
  assert.ok(read('scripts/kandidat-live/KOERSEL.md').includes(`first call from the ${version} server`));
});

test('F7: all client scratch directories are ignored, including future names', () => {
  for (const path of ['.sv-client-runs/out.json', '.sv-client-tools/out.txt', '.sv-client-tests/out.txt', '.sv-client-new/out.txt']) {
    const r = spawnSync('git', ['-c', 'core.excludesFile=/dev/null', 'check-ignore', '--no-index', path], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, path + ': ' + r.stderr);
  }
});

test('F8: ws override and resolved lock agree', () => {
  const pkg = JSON.parse(read('demo-video-src/package.json'));
  const lock = JSON.parse(read('demo-video-src/package-lock.json'));
  const versions = Object.entries(lock.packages).filter(([p]) => /(^|\/)node_modules\/ws$/.test(p)).map(([, p]) => p.version);
  assert.ok(versions.length);
  assert.ok(versions.every(v => v === pkg.overrides.ws));
  assert.equal(pkg.overrides.ws, '8.23.1');
});

test('F8: Remotion semver does not retain the reported 7.5.3 lock', () => {
  const lock = JSON.parse(read('demo-video-src/package-lock.json'));
  const versions = Object.entries(lock.packages).filter(([p]) => /(^|\/)node_modules\/semver$/.test(p)).map(([, p]) => p.version);
  assert.ok(versions.length);
  assert.ok(!versions.includes('7.5.3'), `semver locks: ${versions.join(', ')}`);
  const pkg = JSON.parse(read('demo-video-src/package.json'));
  assert.equal(pkg.overrides['semver@7.5.3'], '7.8.6');
  const target = lock.packages['node_modules/semver'];
  const existing = lock.packages['node_modules/css-loader/node_modules/semver'];
  for (const field of ['version', 'resolved', 'integrity']) assert.equal(target[field], existing[field], field);
  assert.equal(target.version, '7.8.6');
});

test('F9: list generator comments explain behavior without private review references', () => {
  const source = read('scripts/generate-docs.py');
  const comment = source.slice(source.indexOf('def _liste('), source.indexOf('def _liste(') + 900);
  assert.doesNotMatch(comment, /Gustav|014-S5|review af 0\.14/);
});

test('F9: named test comments contain no internal review files or quotations', () => {
  for (const path of ['test/docs-kopiknap.test.mjs', 'test/docs-lister.test.mjs', 'test/klienter-uden-model.test.mjs']) {
    assert.doesNotMatch(read(path), /Gustav|014-S5|plan 2\.1|REVIEW[-_.]|fund\//i, path);
  }
});
