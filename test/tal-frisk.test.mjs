import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { medTal, python } from './tal-attrap.mjs';
import { paaSammeDag } from './hjaelp/samme-dag.mjs';

// tal-frisk.py koerer kun i Linux-workflowet (tal-frisk.yml: runs-on ubuntu-latest). Paa Windows-runneren naaede attrappen aldrig
// et kald (MAALT 9/12, PR #153: 20 af 20 roede med kald []); aarsagen er UMAALT, og scriptet koeres aldrig paa Windows.
const test = process.platform === 'win32'
  ? (navn) => nodeTest(navn, { skip: 'tal-frisk.py koerer kun paa Linux (tal-frisk.yml)' }, () => {})
  : (navn, fn) => nodeTest(navn, paaSammeDag(fn));

const SKRIPT = fileURLToPath(new URL('../scripts/tal-frisk.py', import.meta.url));
const workflow = (f) => readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8');
const dag = (alder) => new Date(Date.now() - alder * 86400000).toISOString().slice(0, 10);
const god = () => ({
  maalt: dag(0), cws: 2893, cws_dato: dag(1), cws_butik: 2000,
  browser: { npm_i_alt: 21690, npm_30_dage: 4968, stjerner: 66, forks: 18 },
  computer: { npm_i_alt: 663, npm_30_dage: 290, stjerner: 1, forks: 0 },
});
const KILDE = 'https://gustavlouv.com/tal.json';
const koer = (data, status = 200, kaldAntal = 1) => medTal(data, async (attrap, kald) => {
  const r = await attrap([SKRIPT]);
  assert.deepEqual(kald, Array(kaldAntal).fill(KILDE), 'hele scriptet skal hente den lokale attrap, og kun saa mange gange');
  assert.match(r.stdout, /selvtest groen/, r.stdout + r.stderr);
  return r;
}, status);
const roed = async (data, grund, status = 200, kaldAntal = 1) => {
  const r = await koer(data, status, kaldAntal);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, grund);
  assert.doesNotMatch(r.stdout, /✓/);
};
// De felter, forsiden og stjerner.py laeser (review 24/11: resten af den faelles fil er andre siders).
const felter = ['cws', 'browser.npm_i_alt', 'browser.stjerner'];
function saet(data, sti, vaerdi, slet = false) {
  const dele = sti.split('.'), felt = dele.pop();
  const o = dele.length ? data[dele[0]] : data;
  if (slet) delete o[felt]; else o[felt] = vaerdi;
  return data;
}

test('tal-frisk: en frisk komplet fil er groen', async () => {
  const r = await koer(god());
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /✓ tal.json er frisk og komplet/);
});

test('tal-frisk: gammel maalt giver exit 1', () => roed({ ...god(), maalt: dag(3) }, /maalt er mere end 2 doegn/));
test('tal-frisk: gammel cws_dato giver exit 1', () => roed({ ...god(), cws_dato: dag(5) }, /cws_dato er mere end 4 doegn/));

for (const felt of ['cws', 'browser.npm_i_alt']) {
  test(`tal-frisk: 0 i ${felt} giver exit 1`, () => roed(saet(god(), felt, 0), new RegExp(felt)));
}
for (const [navn, vaerdi, slet] of [['negativt tal', -1], ['manglende felt', null, true], ['streng', '12'], ['bool', true], ['decimaltal', 1.5]]) {
  test(`tal-frisk: ${navn} i hvert talfelt giver exit 1`, async () => {
    for (const felt of felter) await roed(saet(god(), felt, vaerdi, slet), new RegExp(felt));
  });
}

test('tal-frisk: 0 er gyldigt for stjerner', async () => {
  assert.equal((await koer(saet(god(), 'browser.stjerner', 0))).status, 0);
});

test('tal-frisk: felter, browsermcp.dev ikke bruger, doemmes ikke', async () => {
  const udenComputer = god(); delete udenComputer.computer;
  for (const data of [udenComputer, { ...god(), computer: null }, { ...god(), computer: { ekstra: 'ukendt' } },
    saet(god(), 'browser.forks', null, true), saet(god(), 'browser.npm_30_dage', 'x'), saet(god(), 'cws_butik', -1), saet(god(), 'browser.ekstra', [1]),
    { ...god(), nyt_felt: 'fra en anden side' }]) {
    const r = await koer(data);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  }
});

test('tal-frisk: ukendt struktur og ugyldige datoer giver exit 1', async () => {
  for (const data of [null, [], {}, { ...god(), browser: [] }, { ...god(), browser: null }]) await roed(data, /UMAALT/);
  for (const felt of ['maalt', 'cws_dato']) {
    for (const dato of [null, '2026-02-30', '2026-13-01', '2026-11-1', 20261123, dag(-1)]) {
      await roed({ ...god(), [felt]: dato }, new RegExp(felt));
    }
    await roed(saet(god(), felt, null, true), new RegExp(felt));
  }
});

test('tal-frisk: ikke-JSON giver exit 1', () => roed('<html>fejl</html>', /ikke gyldig JSON/));
test('tal-frisk: HTTP 500 giver exit 1 selv med gyldig JSON, efter tre forsoeg', () => roed(god(), /aarsag: HTTP 500/, 500, 3));
test('tal-frisk: andre HTTP-statusser end 200 giver exit 1', async () => {
  for (const status of [201, 204, 302, 404]) await roed(god(), new RegExp(`aarsag: HTTP ${status}`), status);
});
test('tal-frisk: NaN og Infinity er ikke JSON', async () => {
  for (const n of ['NaN', 'Infinity', '-Infinity']) await roed(JSON.stringify(god()).replace('2893', n), /ikke gyldig JSON/);
});

test('tal-frisk: netfejl giver exit 1, efter tre forsoeg', () => roed('', /UMAALT: tal.json kunne ikke hentes/, null, 3));

test('tal-frisk: en forbigaaende fejl proeves igen, og et svar paa andet forsoeg er groent', async () => {
  for (const foerst of [503, 429, null]) {
    const r = await koer(god(), [foerst, 200], 2);
    assert.equal(r.status, 0, `${foerst}: ${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /✓ tal.json er frisk og komplet/);
  }
});

// Review 24/11 (S4): fundet maa ikke skifte med fejltypen. Workflowet sender kun ✗-linjerne til vagt-besked.sh, og et nyt
// fund giver en ny mail; aarsagen staar derfor paa sin egen linje uden ✗.
test('tal-frisk: fundet er det samme, uanset hvilken fejl der ramte; aarsagen staar uden for fundet', async () => {
  const fund = [];
  for (const status of [500, 502, 503, null]) {
    const r = await koer(god(), status, 3);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    const linjer = r.stdout.split('\n');
    fund.push(linjer.filter((l) => l.includes('✗')).join('\n').trim());
    assert.ok(linjer.some((l) => /aarsag: /.test(l) && !l.includes('✗')), `aarsagen skal staa paa sin egen linje uden ✗: ${r.stdout}`);
  }
  assert.deepEqual(fund, Array(4).fill('✗ UMAALT: tal.json kunne ikke hentes'), JSON.stringify(fund));
});

// Review 24/11 (nit 1): attrappen kaster selv fejlen ved 3xx, saa vaernet mod omdirigering blev aldrig proevet. Her svarer
// en lokal server 302 til en adresse, der svarer 200: uden vaernet ville hentningen ende paa 200.
test('tal-frisk: en omdirigering foelges ikke, ogsaa naar maalet ville svare 200', async () => {
  const r = await python(['-c', `import http.server, runpy, threading, urllib.request
b = runpy.run_path(${JSON.stringify(SKRIPT)})
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/tal.json':
            self.send_response(302); self.send_header('Location', '/andet.json'); self.send_header('Content-Length', '0'); self.end_headers()
        else:
            krop = b'{}'
            self.send_response(200); self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(krop))); self.end_headers(); self.wfile.write(krop)
    def log_message(self, *a): pass
s = http.server.HTTPServer(('127.0.0.1', 0), H)
threading.Thread(target=s.serve_forever, daemon=True).start()
url = 'http://127.0.0.1:%d/tal.json' % s.server_address[1]
with urllib.request.urlopen(url, timeout=10) as r:
    assert r.status == 200, 'kontrol: en almindelig hentning foelger omdirigeringen til 200'
status, svar = b['hent_en_gang'](url)
assert (status, svar) == (302, b''), (status, svar)
print('OK')
`]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^OK$/m);
});

test('tal-frisk: praecis 2/4 doegn er groen, et sekund mere er roedt, altid i UTC', async () => {
  const data = { ...god(), maalt: '2026-11-22', cws_dato: '2026-11-20' };
  const r = await python(['-c', `import runpy, datetime as dt, json
b = runpy.run_path(${JSON.stringify(SKRIPT)})
data = json.loads(${JSON.stringify(JSON.stringify(data))})
nu = dt.datetime.fromisoformat('2026-11-24T01:00:00+01:00')
assert b['dom'](data, nu)[0] is False
for felt in ('maalt', 'cws_dato'):
    d = dict(data)
    d['cws_dato' if felt == 'maalt' else 'maalt'] = '2026-11-24'
    roed, fund = b['dom'](d, nu + dt.timedelta(seconds=1))
    assert roed and len(fund) == 1 and felt in fund[0], fund
`]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('tal-frisk: selvtesten er groen uden hentning; fejlet selvtest giver ingen dom eller hentning', async () => {
  const r = await python([SKRIPT, '--selvtest', '--url', 'http://127.0.0.1:1/maa-ikke-hentes']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /selvtest groen/);
  const fejl = await python(['-c', `import runpy, sys
b = runpy.run_path(${JSON.stringify(SKRIPT)})
b['main'].__globals__['selvtest'] = lambda: ['indbygget kontrol fejlede']
def forbudt(url): raise AssertionError('hent blev kaldt')
b['main'].__globals__['hent'] = forbudt
sys.exit(b['main']())`]);
  assert.equal(fejl.status, 1, fejl.stdout + fejl.stderr);
  assert.match(fejl.stdout, /selvtesten fejlede - ingen dom/);
  assert.doesNotMatch(fejl.stdout + fejl.stderr, /hent blev kaldt|selvtest groen/);
});

test('tal-frisk: daglig workflow med SHA, pipefail og separat besked-job for baade roed og groen', () => {
  const wf = workflow('tal-frisk.yml');
  const cron = wf.match(/cron: "(\d+) (\d+) \* \* \*"/);
  assert.ok(cron, 'daglig cron mangler');
  assert.match(wf, /workflow_dispatch:/);
  for (const f of readdirSync(new URL('../.github/workflows/', import.meta.url)).filter((f) => /butik-npm|flader-ens|spaerre/.test(f))) {
    for (const m of workflow(f).matchAll(/cron:\s*['"](\d+) /g)) assert.notEqual(cron[1], m[1], `${f}: samme minut`);
  }
  const actions = [...wf.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);
  assert.equal(actions.length, 2);
  for (const action of actions) assert.match(action, /^actions\/checkout@[a-f0-9]{40}$/);
  assert.match(wf, /group: vagt-tal-frisk\s+cancel-in-progress: false/);
  const [maal, besked] = wf.split('\n  besked:\n');
  assert.doesNotMatch(maal, /issues: write|continue-on-error/);
  assert.match(maal, /set -o pipefail\s+python3 scripts\/tal-frisk.py 2>&1 \| tee/);
  assert.match(maal, /fund: \$\{\{ steps\.fund\.outputs\.tekst \}\}/);
  assert.match(maal, /id: fund\s+if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(besked, /needs: tal-frisk\s+if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(besked, /permissions:\s+contents: read\s+issues: write/);
  assert.match(besked, /GH_TOKEN: \$\{\{ github.token \}\}/);
  assert.match(besked, /FUND: \$\{\{ needs.tal-frisk.outputs.fund \}\}/);
  assert.match(besked, /bash scripts\/vagt-besked.sh tal-frisk "\$\{\{ needs.tal-frisk.result == 'success' && 'ok' \|\| 'roed' \}\}" "\$RUNNER_TEMP\/fund.txt"/);
});
