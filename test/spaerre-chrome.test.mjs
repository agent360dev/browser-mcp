// 25/11-2026: GitHubs flowproeve hentede Chrome for Testing fra en cache med noeglen «cft-<os>-<arch>-stable». Noeglen skifter
// aldrig, saa en Chrome fra 24/9 blev genbrugt ved hver koersel i to maaneder (sidst 23/11; `gh cache list`), mens brugerne og
// udgivelseslinjen (frisk kopi, henter den nyeste) koerer Chrome 158. Noeglen skal baere versionen, saa en ny stabil hentes selv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = fileURLToPath(new URL('..', import.meta.url)); // .pathname gav D:\\D:\\... paa Windows
const wf = readFileSync(join(rod, '.github/workflows/spaerre.yml'), 'utf8');

test('spaerre.yml: Chrome-cachens noegle baerer den aktuelle stabile version, ikke ordet stable', () => {
  const trin = wf.match(/- name: cache Chrome for Testing\n(?:[ \t]+.*\n)+?[ \t]+key: (.*)\n/);
  assert.ok(trin, 'cache-trinnet for Chrome for Testing mangler');
  assert.match(trin[1], /\$\{\{ steps\.cft\.outputs\.version \}\}/, 'noeglen skal baere versionen fra trinnet «cft»');
  assert.doesNotMatch(trin[1], /-stable\b/, 'en fast noegle genbruger den samme gamle Chrome, saa laenge cachen bruges');
});

test('spaerre.yml: versionen findes foer cachen, i Chrome for Testings egen liste', () => {
  const cft = wf.indexOf('        id: cft\n'), cache = wf.indexOf('- name: cache Chrome for Testing');
  assert.ok(cft > -1 && cft < cache, 'trinnet «cft» skal koere foer cache-trinnet');
  const kode = wf.slice(cft, cache);
  assert.match(kode, /https:\/\/googlechromelabs\.github\.io\/chrome-for-testing\/last-known-good-versions\.json/);
  assert.match(kode, /\.channels\.Stable\.version/);
  assert.match(kode, /echo "version=\$v" >> "\$GITHUB_OUTPUT"/);
});
