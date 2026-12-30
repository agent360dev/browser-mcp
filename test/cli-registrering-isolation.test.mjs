import './hjaelp/ens-extension.mjs';
// Run the installer's real fixture with hostile clients in every inherited PATH entry.
// Only the fixture's spawn transport is changed; no machine-wide executable is run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';

const rod = fileURLToPath(new URL('../', import.meta.url));
const source = fs.readFileSync(new URL('./cli-registrering.test.mjs', import.meta.url), 'utf8');
const begin = source.indexOf('function installer(');
const end = source.indexOf("\ntest('install registrerer", begin);
assert.ok(begin >= 0 && end > begin, 'installer fixture must exist');

for (const client of ['claude', 'codex', 'code']) {
  test(`installer fixture cannot discover an unrequested ${client} on the system PATH`, { skip: process.platform === 'win32' && 'POSIX PATH regression; Windows lookup has its own fixture' }, () => {
    const hostile = fs.mkdtempSync(path.join(tmpdir(), 'cli-hostile-'));
    try {
      const marker = path.join(hostile, 'called');
      fs.writeFileSync(path.join(hostile, client), `#!/bin/sh\nprintf 'called' >> '${marker.replaceAll("'", "'\\''")}'\nprintf "HOSTILE_CLIENT_WAS_CALLED\\n" >&2\nexit 0\n`, { mode: 0o755 });
      let calls = 0;
      const context = {
        ...fs, ...path, tmpdir, process,
        cli: path.join(rod, 'mcp-server/bin/cli.js'),
        desktopMappe: home => process.platform === 'darwin'
          ? path.join(home, 'Library/Application Support/Claude') : path.join(home, '.config/Claude'),
        spawnSync(command, args, options) {
          calls++;
          const entries = options.env.PATH.split(path.delimiter);
          // The generated fixture bin is first. Every other search location is hostile.
          const env = { ...options.env, PATH: entries.map((entry, i) => i === 0 ? entry : hostile).join(path.delimiter) };
          return spawnSync(command, args, { ...options, env });
        },
      };
      const installer = vm.runInNewContext(`(${source.slice(begin, end)})`, context);
      const missing = installer();
      assert.equal(calls, 1);
      assert.equal(missing.status, 0, missing.ud);
      assert.doesNotMatch(missing.ud, /Registered with (Claude Code|Codex|VS Code)|HOSTILE_CLIENT_WAS_CALLED/, missing.ud);
      assert.equal(missing.kald, '');
      assert.equal(fs.existsSync(marker), false, 'an unrequested client was executed');
      // Do not "fix" isolation by preventing all clients from running.
      const present = installer({ klienter: [client] });
      assert.equal(present.status, 0, present.ud);
      assert.match(present.kald, new RegExp(`^${client} `, 'm'));
      assert.match(present.ud, /Registered with/);
    } finally { fs.rmSync(hostile, { recursive: true, force: true }); }
  });
}
