/**
 * scripts/oensker.py - alle sager med maerket «wish» paa én liste (139-4).
 *
 * Koerer scriptet med gemte svar: en falsk `gh` ligger foerst i PATH, og intet roerer nettet. Attrappen svarer som
 * GitHub: uden --state kun aabne sager, uden --limit kun 30, nyeste foerst, og kun de felter --json beder om.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { ROD } from './hjaelp/udvidelses-sele.mjs';

const SKRIPT = join(ROD, 'scripts/oensker.py');
const POSIX = process.platform === 'win32' && 'den falske gh er et script med shebang';

const GH = `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, JSON.stringify(a) + '\\n');
const svar = JSON.parse(fs.readFileSync(process.env.GH_SVAR, 'utf8'));
if (svar.fejl && (!svar.ved || a.includes(svar.ved))) { process.stderr.write(svar.fejl); process.exit(1); }
if ('raa' in svar) { process.stdout.write(svar.raa); process.exit(0); }
const valg = (n, std) => (a.includes(n) ? a[a.indexOf(n) + 1] : std);
const state = valg('--state', 'open').toUpperCase();
const felter = valg('--json', '').split(',');
const ud = (a[0] === 'pr' ? svar.pr : svar.issue)
  .filter(t => state === 'ALL' || t.state === state)
  .filter(t => !a.includes('--label') || t.labels.some(l => l.name === valg('--label')))
  .sort((x, y) => y.number - x.number).slice(0, Number(valg('--limit', 30)));
process.stdout.write(JSON.stringify(ud.map(t => Object.fromEntries(felter.map(f => [f, t[f]])))));
`;

const kommentar = (login, authorAssociation) => ({ author: { login }, authorAssociation, createdAt: '2026-12-02T08:00:00Z', body: 'x' });
const sag = (number, title, mere = {}) => ({
  number, title, state: 'OPEN', createdAt: '2026-12-01T08:00:00Z', body: '', labels: [{ name: 'wish' }],
  author: { login: 'fremmed-konto', name: 'Fornavn Prøvesen', is_bot: false }, comments: [], reactionGroups: [], ...mere });
const SVARET = { comments: [kommentar('holdet-konto', 'MEMBER')] };
const FEJLSAG = sag(1, 'En fejl, ikke et ønske', { labels: [{ name: 'bug' }], ...SVARET });

function rig(t) {
  const d = mkdtempSync(join(tmpdir(), 'oensker-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  mkdirSync(join(d, 'bin')); mkdirSync(join(d, 'cwd'));
  writeFileSync(join(d, 'bin/gh'), GH); chmodSync(join(d, 'bin/gh'), 0o755);
  const log = join(d, 'gh.log');
  return {
    d, cwd: join(d, 'cwd'),
    kald: () => readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)),
    koer(svar, ...args) {
      writeFileSync(join(d, 'svar.json'), JSON.stringify(Array.isArray(svar) ? { issue: svar, pr: [] } : svar));
      const r = spawnSync('python3', [SKRIPT, ...args], { cwd: join(d, 'cwd'), encoding: 'utf8', timeout: 30000,
        env: { ...process.env, PATH: join(d, 'bin') + delimiter + process.env.PATH, GH_LOG: log, GH_SVAR: join(d, 'svar.json') } });
      return { kode: r.status, ud: r.stdout, fejl: r.stderr, alt: r.stdout + r.stderr };
    },
    json(svar, ...args) {
      const r = this.koer(svar, '--json', ...args);
      assert.equal(r.kode, 0, r.alt);
      return JSON.parse(r.ud);
    },
  };
}
const nr = (j, n) => j.oensker.find(o => o.nummer === n);


test('a closed bug still identifies the maintainer and the reply status', { skip: POSIX }, t => {
  const r = rig(t);
  const j = r.json([
    { ...FEJLSAG, state: 'CLOSED' },
    sag(8, 'Et eksisterende ønske'),
    sag(9, 'Et tidligere svar', { comments: [kommentar('holdet-konto', 'NONE')] })
  ]);
  assert.deepEqual([nr(j, 8).svar, nr(j, 9).svar], ['ikke svaret', 'svaret']);
});

test('names from closed issues are hidden too', { skip: POSIX }, t => {
  const r = rig(t);
  const s = r.koer([
    { ...FEJLSAG, state: 'CLOSED', author: { login: 'lukket-konto', name: 'Lukket Person' } },
    sag(8, 'Lukket-Konto og Lukket Person bad om det')
  ], '--json');
  assert.equal(s.kode, 0, s.alt);
  assert.doesNotMatch(s.alt, /lukket-konto|Lukket Person|holdet-konto/i);
  assert.equal(nr(JSON.parse(s.ud), 8).titel, '[navn] og [navn] bad om det');
});

test('a partly fetched basis says unknown, not unanswered', { skip: POSIX }, t => {
  const r = rig(t);
  const wishes = [sag(8, 'Uden svar'), sag(9, 'Med svar', SVARET)];
  const bugs = n => Array.from({ length: n }, (_, i) => sag(i + 100, 'En fejl', { labels: [{ name: 'bug' }], state: 'CLOSED' }));
  const answers = svar => r.json(svar).oensker.map(o => o.svar);
  const prs = n => Array.from({ length: n }, (_, i) => ({ ...sag(i + 9000, 'pr'), labels: [] }));
  assert.deepEqual(answers([...wishes, ...bugs(4000)]), ['svaret', 'ikke svaret'], 'the whole basis was fetched');
  assert.deepEqual(answers([...wishes, ...bugs(5000)]), ['svaret', 'ukendt'], 'the issue list was cut off');
  assert.deepEqual(answers({ issue: wishes, pr: prs(100) }), ['svaret', 'ukendt'], 'the PR list was cut off');
});

test('a partly fetched basis shows no title, since it may hold a name we did not see', { skip: POSIX }, t => {
  const r = rig(t);
  const older = { ...FEJLSAG, author: { login: 'tidligere-deltager', name: 'Tidligere Personsen' } };
  const wish = sag(9999, 'Forslag fra tidligere-deltager og Tidligere Personsen');
  const bugs = Array.from({ length: 5000 }, (_, i) => sag(i + 100, 'En fejl', { labels: [{ name: 'bug' }], state: 'CLOSED' }));
  const prs = Array.from({ length: 100 }, (_, i) => ({ ...sag(i + 9000, 'pr'), labels: [] }));
  // The older issue is the only place the name appears, and each cut-off list leaves it out.
  for (const svar of [{ issue: [older, ...bugs, wish], pr: [] }, { issue: [wish], pr: [...prs, { ...older, labels: [] }] }]) {
    const s = r.koer(svar, '--json');
    assert.equal(s.kode, 0, s.alt);
    assert.doesNotMatch(s.alt, /tidligere-deltager|Tidligere Personsen/i);
    assert.equal(nr(JSON.parse(s.ud), 9999).titel, '[titel skjult: delvist grundlag]');
  }
});
