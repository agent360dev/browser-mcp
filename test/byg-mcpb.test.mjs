/**
 * MCPB-bundtet (scripts/byg-mcpb.sh, Smitherys "Local (MCPB Bundle)") skal have hvert af serverens egne moduler med.
 *
 * MAALT 3/12-2026 (1.35-diffen): scriptet kopierede en fast liste - index.js, tools.js, batch.js, vagt.js, parring.js - og
 * #133's optagelse.js kom aldrig med, selv om index.js importerer den ved start. Bundtet ville doe med ERR_MODULE_NOT_FOUND,
 * foer det svarede paa noget. Proeven foelger serverens import-kaede fra index.js og kraever, at hver lokal fil kopieres.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, relative, normalize, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const SERVER = join(ROD, 'mcp-server');

/** Serverens lokale moduler, som index.js henter (ogsaa gennem hinanden). Stier relativt til mcp-server/. */
function lokaleModuler() {
  const fundne = new Set();
  const koe = ['index.js'];
  while (koe.length) {
    const rel = koe.pop();
    if (fundne.has(rel)) continue;
    fundne.add(rel);
    const kilde = readFileSync(join(SERVER, rel), 'utf8');
    for (const m of kilde.matchAll(/(?:^|\n)\s*import\s[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
      // Modulstier holdes med / paa alle platforme (byggescriptet og pakkelisten bruger /); join/normalize gav backslash paa Windows.
      const ny = posix.normalize(posix.join(posix.dirname(rel), m[1] || m[2]));
      assert.ok(!ny.startsWith('..'), `${rel} importerer ${m[1] || m[2]} uden for mcp-server/`);
      koe.push(ny);
    }
  }
  return [...fundne].sort();
}

/** De filer under mcp-server/, som byg-mcpb.sh kopierer ind i bundtets server/ (enkeltfiler, globs og hele mapper). */
function kopieret(script) {
  const filer = new Set();
  const mapper = [];
  for (const linje of script.split('\n')) {
    if (!/^\s*cp\s/.test(linje)) continue;
    for (const m of linje.matchAll(/"\$ROD"?\/mcp-server\/([^"\s]+)"?/g)) {
      const sti = m[1].replace(/"$/, '');
      if (/-R\b/.test(linje) && !sti.includes('*')) { mapper.push(sti.replace(/\/$/, '')); continue; }
      if (sti.includes('*')) {
        const mappe = dirname(sti) === '.' ? '' : dirname(sti);
        const moenster = new RegExp('^' + sti.split('/').pop().replace(/\./g, '\\.').replace(/\*/g, '[^/]*') + '$');
        for (const f of readdirSync(join(SERVER, mappe))) if (moenster.test(f)) filer.add(mappe ? `${mappe}/${f}` : f);
      } else filer.add(sti);
    }
  }
  return { filer, mapper };
}

function mangler(script) {
  const { filer, mapper } = kopieret(script);
  return lokaleModuler().filter((f) => !filer.has(f) && !mapper.some((d) => f === d || f.startsWith(d + '/')));
}

test('MCPB-bundtet faar hvert lokalt modul, serveren importerer fra index.js', () => {
  const script = readFileSync(join(ROD, 'scripts', 'byg-mcpb.sh'), 'utf8');
  assert.deepEqual(mangler(script), [], 'byg-mcpb.sh kopierer ikke alle serverens moduler - bundtet ville doe ved start');
});

test('kalibrering: import-kaeden kender optagelse.js, og den faste liste fra foer 3/12 bliver roed', () => {
  assert.ok(lokaleModuler().includes('optagelse.js'), 'proeven ser ikke, at index.js importerer optagelse.js');
  assert.ok(lokaleModuler().includes('extension/parring-protokol.js'), 'proeven foelger ikke kaeden gennem parring.js');
  const gammel = 'cp "$ROD/mcp-server/index.js" "$ROD/mcp-server/tools.js" "$ROD/mcp-server/batch.js" "$ROD/mcp-server/vagt.js" "$ROD/mcp-server/parring.js" "$BYG/server/"\n' +
    'cp -R "$ROD/mcp-server/extension" "$BYG/server/"';
  // 9.3: not pinned to exactly one module any more - a new module of the server (chrome-start.js) is missing from that old list too.
  assert.ok(mangler(gammel).includes('optagelse.js'), 'the fixed list from before 3/12 must still be red on optagelse.js');
  // lokal-hemmelighed.js kom til i 1.35.1; den gamle liste mangler ogsaa den.
  assert.ok(mangler(gammel).includes('lokal-hemmelighed.js'), 'the fixed list from before 3/12 must be red on lokal-hemmelighed.js');
  assert.ok(existsSync(join(SERVER, 'optagelse.js')));
  assert.equal(relative(SERVER, join(SERVER, 'index.js')), 'index.js');
});

test('the bundle smoke test waits for a slow server instead of judging after a fixed 2.6 s', () => {
  const byg = mkdtempSync(join(tmpdir(), 'mcpb-slow-'));
  try {
    mkdirSync(join(byg, 'server'));
    writeFileSync(join(byg, 'server', 'package.json'), '{"type":"module"}');
    const navne = [...readFileSync(join(SERVER, 'tools.js'), 'utf8').matchAll(/name: *['"](browser_[a-z_]+)['"]/g)].map((m) => m[1]);
    const { version } = JSON.parse(readFileSync(join(SERVER, 'package.json'), 'utf8'));
    const bundt = (info, tools, ms = 0) => {
      writeFileSync(join(byg, 'server', 'index.js'), `
let ind = '';
process.stdin.on('data', (d) => { ind += d; });
setTimeout(() => {
  const svar = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
  svar({ jsonrpc: '2.0', id: 1, result: { serverInfo: ${JSON.stringify(info)} } });
  svar({ jsonrpc: '2.0', id: 2, result: { tools: ${JSON.stringify(tools.map((name) => ({ name })))} } });
}, ${ms});
`);
      return spawnSync(process.execPath, [join(ROD, 'scripts', 'mcpb-roegtest.mjs'), byg], { encoding: 'utf8', timeout: 150000 });
    };
    const r = bundt({ name: 'agent360-browser', version }, navne, 4000);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(existsSync(join(byg, 'payload.json')));
    // The right number of tools is not enough: another server, another version or other tools must be refused.
    for (const [info, tools] of [[{ name: 'slow', version }, navne], [{ name: 'agent360-browser', version: '0' }, navne], [{ name: 'agent360-browser', version }, navne.map((_, i) => 'browser_' + i)]]) {
      assert.equal(bundt(info, tools).status, 1, `accepted ${JSON.stringify(info)} with ${tools[0]}`);
    }
  } finally { rmSync(byg, { recursive: true, force: true }); }
});
