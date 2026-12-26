import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, existsSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
const workflow = JSON.parse(readFileSync(new URL('../.github/workflows/klienter.yml', import.meta.url), 'utf8'));
const job = workflow.jobs['uden-model'];
const all = job.strategy.matrix.client;
const npmClients = all.filter(c => c.package);
const archives = all.filter(c => !c.package);
const script = job.steps.find(s => s.name === 'Install the client without configuring a model').run;
const LINUX = platform() !== 'linux' && 'the install step runs only on ubuntu-latest; its command stubs are shell scripts';

test('F3: all seven npm client installations name an exact version and its integrity', () => {
  assert.equal(npmClients.length, 7);
  const unlocked = npmClients.filter(c => !/@\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(c.package));
  assert.deepEqual(unlocked.map(c => c.id), [], 'unlocked npm clients');
  for (const c of npmClients) assert.match(c.integrity ?? '', /^sha512-[A-Za-z0-9+/]{86}==$/, c.id);
});

test('F3: Goose and Cursor come from a versioned archive with a sha256, never from an installer script', () => {
  assert.deepEqual(archives.map(c => c.id), ['goose', 'cursor']);
  for (const c of archives) {
    assert.match(c.url ?? '', /^https:\/\/\S+\/v?\d+\.\d+\.\d+[\w.-]*\/\S+\.tar\.(?:gz|bz2)$/, c.id);
    assert.match(c.sha256 ?? '', /^[0-9a-f]{64}$/, c.id);
  }
  assert.doesNotMatch(script, /releases\/download\/stable\/|https:\/\/cursor\.com\/install\b|install\.sh|download_cli/, 'mutable shell installer');
});

test('F3: the fresh-HOME job uses the same Gemini CLI version as the matrix', () => {
  const version = npmClients.find(c => c.id === 'gemini').package.split('@').at(-1);
  const probe = workflow.jobs['e1-gemini-fresh-home'].steps.at(-1).run;
  const named = [...probe.matchAll(/\b\d+\.\d+\.\d+\b/g)].map(m => m[0]);
  assert.ok(named.length > 0);
  assert.deepEqual([...new Set(named)], [version]);
});

// Runs the workflow's own install step. The download is `bytes`; every command that would use it is logged.
function install(client, bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'client-pin-'));
  try {
    const bin = join(dir, 'bin'); mkdirSync(bin);
    const used = join(dir, 'used.txt');
    const stub = (name, body) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755);
    };
    writeFileSync(join(dir, 'download'), bytes);
    const program = `mkdir -p "$(dirname "$target")"; printf '#!/bin/sh\\necho --print 1.0.0\\n' > "$target"; chmod +x "$target"`;
    stub('curl', `while [ "$#" -gt 0 ]; do case "$1" in -o|--output) cp "$FIXTURE/download" "$2"; exit ;; esac; shift; done; exit 92`);
    stub('tar', `echo tar >> "$FIXTURE/used.txt"; target="$RUNNER_TEMP/client-bin/$CLIENT_BIN"; ${program}`);
    stub('npm', `if [ "$1" = pack ]; then
  while [ "$#" -gt 0 ]; do [ "$1" = --pack-destination ] && cp "$FIXTURE/download" "$2/client.tgz"; shift; done; exit 0
fi
command=$1; while [ "$#" -gt 1 ]; do shift; done
echo "npm $command \${1##*/}" >> "$FIXTURE/used.txt"; target="$GITHUB_WORKSPACE/.sv-client-tools/node_modules/$CLIENT_BIN"; ${program}`);
    for (const name of ['bash', 'sh']) stub(name, 'echo "installer script" >> "$FIXTURE/used.txt"; exit 93');
    const matrix = Object.fromEntries(Object.entries(job.env)
      .map(([name, value]) => [name, String(client[/matrix\.client\.(\w+)/.exec(value)[1]] ?? '')]));
    const env = join(dir, 'env');
    const r = spawnSync('/bin/bash', ['-e', '-o', 'pipefail', '-c', script], {
      encoding: 'utf8', timeout: 20000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...matrix, FIXTURE: dir, RUNNER_TEMP: dir, GITHUB_WORKSPACE: dir, GITHUB_ENV: env },
    });
    return { status: r.status, out: r.stdout + r.stderr, used: existsSync(used) ? readFileSync(used, 'utf8') : '',
      env: existsSync(env) ? readFileSync(env, 'utf8') : '' };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

for (const client of all) {
  test(`F3: ${client.id} refuses a modified download before anything uses it`, { skip: LINUX }, () => {
    const r = install(client, 'modified download; the pinned hash must reject this');
    assert.equal(r.used, '', 'the modified download was used before verification');
    assert.notEqual(r.status, 0, 'modified bytes must stop the installation');
    assert.match(r.out, /does not match its pinned (?:integrity|sha256)/);
    assert.equal(r.env, '');
  });
  test(`F3: ${client.id} accepts the bytes that match its pin`, { skip: LINUX }, () => {
    const bytes = `fixture for ${client.id}`;
    const hash = (name, form) => createHash(name).update(bytes).digest(form);
    const r = install({ ...client, ...(client.package ? { integrity: 'sha512-' + hash('sha512', 'base64') } : { sha256: hash('sha256', 'hex') }) }, bytes);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.used, client.package ? 'npm install client.tgz\n' : 'tar\n');
    assert.ok(r.env.startsWith('CLIENT_EXECUTABLE=') && r.env.endsWith(`/${client.bin}\n`), r.env);
  });
}
