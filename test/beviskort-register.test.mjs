// beviskort.sh: registerlinjen foelger samme regel som vagten flader-ens (29/11-2026, efter omdoebningen Agent360dk -> agent360dev).
// Loekken laeses ud af scriptet og koeres med en attrap for curl, saa proeven foelger koden og ikke bruger nettet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const rod = join(dirname(fileURLToPath(import.meta.url)), '..');
const NY = 'io.github.agent360dev/browser-mcp', FOER = 'io.github.Agent360dk/browser-mcp';
const svar = (navn, ...versioner) => JSON.stringify({ servers: versioner.map((v) => ({ server: { name: navn, version: v } })) });

test('beviskort: registret laeses under det nye navn foerst, det gamle som reserve, og et ulaeseligt svar er aldrig groent', { skip: process.platform === 'win32' && 'bash-script' }, () => {
  const kilde = readFileSync(join(rod, 'scripts/beviskort.sh'), 'utf8');
  const m = kilde.match(/^REG=-\n[\s\S]*?^done\n/m);
  assert.ok(m, 'registerloekken (REG=- ... done) blev ikke fundet i scripts/beviskort.sh');
  assert.match(m[0], /for REGNAVN in io\.github\.agent360dev\/browser-mcp io\.github\.Agent360dk\/browser-mcp; do/, 'det nye navn skal staa foerst');
  const d = mkdtempSync(join(tmpdir(), 'beviskort-'));
  writeFileSync(join(d, 'curl'), '#!/bin/bash\nu="${@: -1}"; case "$u" in *version=latest*) ;; *) echo "{}"; exit 0;; esac\ncase "$u" in *agent360dev*) f="$NYT";; *) f="$GAMMELT";; esac\n[ "$f" = FEJL ] && exit 7; printf "%s" "$f"\n');
  chmodSync(join(d, 'curl'), 0o755);
  writeFileSync(join(d, 'loekke.sh'), m[0] + 'printf "%s" "$REG"\n');
  const koer = (nyt, gammelt) => {
    const r = spawnSync('bash', [join(d, 'loekke.sh')], { encoding: 'utf8', env: { ...process.env, PATH: d + ':' + process.env.PATH, NYT: nyt, GAMMELT: gammelt } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const tom = '{"servers":[]}', gl = svar(FOER, '1.33.0');
  assert.equal(koer(tom, gl), '1.33.0', 'kun det gamle navn');
  assert.equal(koer(svar(NY, '1.34.0'), gl), '1.34.0', 'det nye navn vinder');
  assert.equal(koer('FEJL', gl), '?', 'curl fejler paa det nye navn');
  assert.equal(koer('<html>502</html>', gl), '?', 'ikke-JSON');
  assert.equal(koer('{"error":"x"}', gl), '?', 'svar uden servers-liste');
  assert.equal(koer(svar(NY, '1.34.0', '1.33.0'), gl), '?', 'to raekker for det nye navn');
  assert.equal(koer('{"servers":[],"metadata":{"nextCursor":"x"}}', gl), '?', 'flere sider uden vores raekke');
  assert.equal(koer(svar(NY + '-other', '9.9.9'), gl), '1.33.0', 'et navn, der begynder med vores, er ikke os');
  assert.equal(koer(tom, tom), '-', 'ingen af navnene');
  assert.equal(koer(tom, 'FEJL'), '?', 'curl fejler paa det gamle navn');
});
