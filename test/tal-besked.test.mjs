import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const workflowPath = process.env.TAL_WORKFLOW
  || fileURLToPath(new URL('../.github/workflows/tal.yml', import.meta.url));
const referencePath = fileURLToPath(new URL('../.github/workflows/tal-frisk.yml', import.meta.url));
const posix = { skip: process.platform === 'win32' && 'Workflow parsing uses the POSIX Ruby installation.' };

function parseWorkflow(path) {
  const parsed = spawnSync('ruby', ['-rjson', '-ryaml', '-e',
    'puts JSON.generate(YAML.safe_load(STDIN.read))'], {
    input: readFileSync(path, 'utf8'), encoding: 'utf8',
  });
  assert.equal(parsed.status, 0, parsed.stderr || parsed.error?.message);
  return JSON.parse(parsed.stdout);
}

test('the stats job reports red and green through the shared guard script', posix, () => {
  const workflow = parseWorkflow(workflowPath);
  const reference = parseWorkflow(referencePath).jobs.besked;
  const notification = workflow.jobs.besked;
  assert.ok(notification, 'tal.yml must have a separate besked job');
  assert.ok(workflow.jobs.tal, 'The notification must depend on the stats job');
  assert.deepEqual([notification.needs].flat(), ['tal']);
  assert.equal(notification.if, reference.if, 'Skal ogsaa koere ved groen, saa vagtens issue lukkes igen');
  assert.equal(notification['runs-on'], reference['runs-on']);
  assert.deepEqual(notification.permissions, reference.permissions);
  assert.equal(notification.permissions.issues, 'write');
  assert.equal(workflow.permissions.issues, undefined, 'Issue writes belong to the notification job');

  const checkout = notification.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  const referenceCheckout = reference.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
  assert.deepEqual(checkout, referenceCheckout);
  assert.ok(checkout, 'The notification job must check out the script');
  for (const step of notification.steps.filter((step) => step.uses)) {
    assert.match(step.uses, /@[a-f0-9]{40}$/);
  }

  const callsGuard = (step) => step.run?.includes('bash scripts/vagt-besked.sh ');
  const calls = notification.steps.filter(callsGuard);
  assert.equal(calls.length, 1, 'The job must invoke the shared guard once');
  const step = calls[0];
  assert.equal(step.env.GH_TOKEN, '${{ github.token }}');
  const guardCommand = (entry) => entry.run.split('\n')
    .find((line) => line.trim().startsWith('bash scripts/vagt-besked.sh ')).trim();
  assert.equal(guardCommand(step), guardCommand(reference.steps.find(callsGuard)).replaceAll('tal-frisk', 'tal'));
  assert.match(step.run, />\s*"\$RUNNER_TEMP\/fund\.txt"\s*\n\s*bash scripts\/vagt-besked\.sh/,
    'The findings file must exist before the guard reads it');
});
