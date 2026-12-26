/**
 * Sidegeneratoren maa ikke skrive en forkert dato, fordi git var for langsom.
 *
 * MAALT 23/12: hvert git-kald havde 10 s loft, og tidsudloebet blev slugt. Paa en travl maskine gav 3 af 3 koersler mindst én
 * forkert datePublished med exit 0. Her er git en attrap, der aldrig svarer: generatoren skal stoppe med en fejl.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const POSIX = process.platform !== 'win32';

/** Generatoren i en kopi uden film, med `git` som det, `krop` siger. */
function koer(krop, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gen-frist-'));
  try {
    for (const m of ['scripts', 'content', 'docs']) cpSync(join(REPO, m), join(dir, m), { recursive: true, filter: (p) => !/\.(mp4|webm|gif)$/.test(p) });
    mkdirSync(join(dir, 'mcp-server'));
    cpSync(join(REPO, 'mcp-server', 'tools.js'), join(dir, 'mcp-server', 'tools.js'));   // tallet for værktøjer læses derfra
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'git'), `#!/bin/sh\n${krop}\n`);
    chmodSync(join(dir, 'bin', 'git'), 0o755);
    const r = spawnSync('python3', [join(dir, 'scripts', 'generate-docs.py')], { encoding: 'utf8', timeout: 300_000, env: { ...process.env, ...env, PATH: join(dir, 'bin') + delimiter + process.env.PATH } });
    return { kode: r.status, stderr: r.stderr, sitemap: readFileSync(join(dir, 'docs', 'sitemap.xml'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}

// Tre steder spørger om en dato, og hvert sted fanger sine egne fejl. Git tier derfor kun ét sted ad gangen: ellers stopper et andet
// sted generatoren, og prøven er grøn, selv om det sted, den skulle prøve, sluger fejlen (målt 23/12).
const SIDE = '/browsermcp-compare-mcp-chrome.md';
const TAVS = {
  'en sides commits': `case "$1 $*" in log*${SIDE}) exec sleep 60;; esac`,
  'en sides ucommittede aendringer': `case "$1 $*" in status*${SIDE}) exec sleep 60;; esac`,
  'en fast side': 'case "$*" in *docs/index.html) exec sleep 60;; esac',
};
for (const [sted, krop] of Object.entries(TAVS)) {
  test(`git svarer ikke (${sted}): generatoren stopper i stedet for at skrive en dato`, { skip: !POSIX }, () => {
    const r = koer(`${krop}\n[ "$1" = log ] && echo 2026-02-03; exit 0`, { DOCS_GIT_TIMEOUT: '15' });
    assert.notEqual(r.kode, 0, 'generatoren sluttede groent, selv om git aldrig svarede');
    assert.match(r.stderr, /TimeoutExpired/);
  });
}

test('svarer git, bruges dens dato', { skip: !POSIX }, () => {
  const r = koer('case "$1" in log) echo 2026-02-03;; esac');
  assert.equal(r.kode, 0, r.stderr);
  assert.match(r.sitemap, /<lastmod>2026-02-03<\/lastmod>/);
});
