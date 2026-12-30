import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
function allowed(file, job, github) {
  const source = read(`.github/workflows/${file}.yml`);
  const block = source.split(`  ${job}:\n`)[1]?.split(/\n  [a-z][\w-]*:/)[0];
  assert.ok(block, job);
  const condition = /^    if: (.+)$/m.exec(block)?.[1];
  if (!condition) return true;
  // These workflow conditions use only the shared JS/Actions boolean operators and startsWith.
  return Boolean(vm.runInNewContext(condition.replace(/^\$\{\{\s*|\s*\}\}$/g, ''), {
    github, startsWith: (text, prefix) => text.toLowerCase().startsWith(prefix.toLowerCase()),
  }));
}
const repo = 'agent360dev/browser-mcp';
const pr = { event_name: 'pull_request', repository: repo, event: { pull_request: {
  user: { login: 'github-actions[bot]' }, base: { ref: 'main' }, head: { ref: 'tal/probe', repo: { full_name: repo } },
} } };
const dispatch = { event_name: 'workflow_dispatch', repository: repo, event: {} };
for (const [file, job] of [['tests', 'andre-platforme'], ['spaerre', 'spaerre']]) {
  test(`F2/S6: ${file} schedules exactly one Mac job in either PR/dispatch order`, () => {
    for (const events of [[pr, dispatch], [dispatch, pr]]) {
      const scheduled = events.filter(github => allowed(file, job, github));
      assert.deepEqual(scheduled.map(e => e.event_name), ['workflow_dispatch']);
    }
  });
  test(`F2/S6: ${file} still checks normal PRs, forks and manual runs`, () => {
    for (const change of [
      { user: { login: 'human' } },
      { base: { ref: 'release' } },
      { head: { ref: 'feature', repo: { full_name: repo } } },
      { head: { ref: 'tal/probe', repo: { full_name: 'fork/browser-mcp' } } },
    ]) {
      assert.equal(allowed(file, job, { ...pr, event: { pull_request: { ...pr.event.pull_request, ...change } } }), true);
    }
    for (const event_name of ['workflow_dispatch', 'push', 'workflow_call']) {
      assert.equal(allowed(file, job, { ...dispatch, event_name }), true);
    }
  });
}
