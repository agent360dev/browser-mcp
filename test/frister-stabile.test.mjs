import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A source root lets the same checks run against the saved pre-change files.
const root = new URL(process.env.STABLE_TEST_ROOT || '../', import.meta.url);
const helper = () => import(new URL('test/hjaelp/frister.mjs', root));

test('idle and saturated hosts keep the base budget; excess load scales per core', async () => {
  const { createDeadlines } = await helper();
  for (const load of [0, 2, 8]) {
    const deadlines = createDeadlines({ load, cores: 8 });
    assert.equal(deadlines.scale, 1);
    assert.equal(deadlines.ms(250), 250);
  }
  const busy = createDeadlines({ load: 32, cores: 8 });
  assert.equal(busy.scale, 4);
  assert.equal(busy.ms(250), 1000);
  assert.equal(createDeadlines({ load: 16, cores: 4 }).scale, busy.scale);
});

test('invalid measurements fall back safely and extreme load has a finite ceiling', async () => {
  const { createDeadlines } = await helper();
  assert.equal(createDeadlines({ load: NaN, cores: 0 }).scale, 1);
  assert.equal(createDeadlines({ load: -1, cores: 8 }).scale, 1);
  assert.equal(createDeadlines({ load: 10000, cores: 1 }).scale, 8);
  assert.equal(createDeadlines({ load: 5, cores: 2 }).ms(3), 8);
});

test('model clock and timers use the same measured scale', async () => {
  const { createDeadlines } = await helper();
  let now = 1000;
  let scheduled;
  const deadlines = createDeadlines({ load: 16, cores: 4, now: () => now,
    schedule: (callback, ms, ...args) => { scheduled = { callback, ms, args }; return 42; } });
  const start = deadlines.clock.now();
  now += 400;
  assert.equal(deadlines.clock.now() - start, 100);
  const callback = () => {};
  assert.equal(deadlines.clock.setTimeout(callback, 25, 'argument'), 42);
  assert.deepEqual(scheduled, { callback, ms: 100, args: ['argument'] });
});

test('half-budget guard reports elapsed time and rejects a slow passing test', async () => {
  const { createDeadlines } = await helper();
  let now = 0;
  const diagnostics = [];
  const context = { diagnostic: (message) => diagnostics.push(message) };
  const deadlines = createDeadlines({ load: 0, cores: 1, now: () => now });
  const registrations = [];
  const timedTest = deadlines.test((...args) => registrations.push(args));
  timedTest('quick', { timeout: 100 }, async () => { now += 49; });
  assert.equal(registrations[0][1].timeout, 100);
  await registrations[0][2](context);
  assert.match(diagnostics[0], /elapsed=.*budget=.*usage=/);
  timedTest('slow', { timeout: 100 }, async () => { now += 51; });
  await assert.rejects(registrations[1][2](context), /exceeded 50%/);
});

test('both suites use measured deadlines and reuse their server fixtures', () => {
  for (const file of ['dialog-1303', 'skaermbillede-sti']) {
    const source = readFileSync(new URL(`test/${file}.test.mjs`, root), 'utf8');
    assert.match(source, /from '\.\/hjaelp\/frister\.mjs'/);
    assert.match(source, /deadlines\.test\(nodeTest\)/);
    assert.match(source, /server fixture is reused/);
    if (file === 'dialog-1303') {
      assert.match(source, /indlaesUdvidelse\(\{ ur: clock\.now/);
      assert.match(source, /u\.ctx\.setTimeout = clock\.setTimeout/);
      assert.match(source, /server \?\?= startServer\(\)/);
    } else {
      assert.match(source, /const key = realpathSync\.native\(cwd\)/);
      assert.match(source, /servers\.set\(key, startServer\(cwd\)\)/);
    }
  }
});

test('weekly and manual workflow repeats only the two suites in ten independent Mac jobs', () => {
  const workflow = readFileSync(new URL('.github/workflows/proever-10x.yml', root), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /cron: "17 3 \* \* 1"/);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request):/m);
  assert.match(workflow, /runs-on: macos-latest/);
  assert.match(workflow, /repeat: \[1, 2, 3, 4, 5, 6, 7, 8, 9, 10\]/);
  assert.match(workflow, /fail-fast: false/);
  assert.match(workflow, /max-parallel: 1/);
  assert.match(workflow, /node --test --test-concurrency=2 ..\/test\/dialog-1303.test.mjs ..\/test\/skaermbillede-sti.test.mjs/);
  assert.doesNotMatch(workflow, /test\/flow|npm test|continue-on-error/);
  const actions = [...workflow.matchAll(/uses: (\S+)/g)];
  assert.equal(actions.length, 2);
  for (const [, action] of actions) assert.match(action, /@[a-f0-9]{40}$/);
});
