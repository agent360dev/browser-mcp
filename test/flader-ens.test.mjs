/**
 * scripts/flader-ens.py - Gustav 19/11-2026: «… og alt andet er ens e2e». Vagten holder MCP-registret, GitHubs seneste
 * udgivelse og browsermcp.dev op mod npm latest; butikken mod npm vogtes af butik-npm.py. Proeverne koerer scriptets
 * egne funktioner (dom, ren) og dets selvtest, og laeser arbejdsgangens filter mod gentagelser; netvaerket roeres ikke.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const rod = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKRIPT = join(rod, 'scripts/flader-ens.py');
const py = (kode) => {
  const r = spawnSync('python3', ['-c', `import importlib.util, datetime as d\ns = importlib.util.spec_from_file_location('f', ${JSON.stringify(SKRIPT)}); f = importlib.util.module_from_spec(s); s.loader.exec_module(f)\n${kode}`], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const tid = (iso) => `d.datetime.fromisoformat(${JSON.stringify(iso)})`;
const NU = tid('2026-11-20T12:00:00+00:00');
const alle = (v) => `{'MCP-registret': ${v}, 'GitHub release': ${v}, 'browsermcp.dev': ${v}}`;

test('flader-ens: alle flader = npm latest er groen', () => {
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-11-01T00:00:00+00:00')}, ${alle("'1.31.0'")}, ${NU})[0])`), 'False');
});

test('flader-ens: en afvigende flade er groen i hoejst 1 dag efter npm, derefter roed', () => {
  const siden = `{'MCP-registret': '1.33.0', 'GitHub release': '1.33.0', 'browsermcp.dev': '1.31.0'}`;
  assert.equal(py(`print(f.dom('1.33.0', ${tid('2026-11-19T12:00:00+00:00')}, ${siden}, ${NU})[0])`), 'False', 'praecis 1 dag');
  assert.equal(py(`print(f.dom('1.33.0', ${tid('2026-11-19T11:59:59+00:00')}, ${siden}, ${NU})[0])`), 'True', '1 dag + 1 sekund');
});

test('flader-ens: en flade foran npm er ogsaa en afvigelse (fx GitHub-udgivelse uden npm)', () => {
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-11-01T00:00:00+00:00')}, {'MCP-registret': '1.31.0', 'GitHub release': '1.33.0', 'browsermcp.dev': '1.31.0'}, ${NU})[0])`), 'True');
});

test('flader-ens: et svar, der ikke kan laeses, er aldrig groent', () => {
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-11-01T00:00:00+00:00')}, {'MCP-registret': None, 'GitHub release': '1.31.0', 'browsermcp.dev': '1.31.0'}, ${NU})[0])`), 'True');
  assert.equal(py(`print(f.dom(None, None, ${alle("'1.31.0'")}, ${NU})[0])`), 'True');
});

test('flader-ens: GitHubs «v»-praefiks fjernes, og andet end en version er ukendt', () => {
  assert.equal(py(`print(f.ren('v1.33.0'), f.ren('1.34.0-beta.1'), f.ren(''), f.ren('latest'))`), '1.33.0 1.34.0-beta.1 None None');
});

test('flader-ens: samme fejl giver samme fund to dage i traek, efter arbejdsgangens eget filter', () => {
  const wf = readFileSync(join(rod, '.github/workflows/flader-ens.yml'), 'utf8');
  const m = wf.match(/sed -E 's\/(.+?)\/\/'/);
  assert.ok(m, 'arbejdsgangens filter (sed -E) blev ikke fundet');
  const filter = (s) => s.replace(new RegExp(m[1], 'g'), '');
  const siden = `{'MCP-registret': '1.33.0', 'GitHub release': '1.33.0', 'browsermcp.dev': '1.31.0'}`;
  const fund = (nu) => py(`print([l for l in f.dom('1.33.0', ${tid('2026-11-10T00:00:00+00:00')}, ${siden}, ${nu})[1] if l.startswith('✗')][0])`);
  const a = fund(tid('2026-11-18T12:00:00+00:00')), b = fund(tid('2026-11-19T12:00:00+00:00'));
  assert.notEqual(a, b, 'dagetallet skal aendre sig (ellers maaler proeven intet)');
  assert.equal(filter(a), filter(b), 'efter filteret skal fundet vaere ens, ellers kommer en ny besked hver morgen');
});

test('flader-ens: selvtesten er groen, og arbejdsgangen sender roedt til vagt-besked', () => {
  const r = spawnSync('python3', [SKRIPT, '--selvtest'], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const wf = readFileSync(join(rod, '.github/workflows/flader-ens.yml'), 'utf8');
  assert.match(wf, /set -o pipefail/);
  assert.match(wf, /bash scripts\/vagt-besked\.sh flader-ens /);
});

// Astras gennemgang af dc8ab79 (20/11-2026, panel-2026-11-20/astra-114.md): fire fund og tre overlevende mutanter.
test('flader-ens: siden laeses kun fra gyldig ld+json for Browser MCP (ikke kommentar, broedtekst eller andet produkt)', () => {
  const blok = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const app = (v, name = 'Browser MCP') => ({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name, softwareVersion: v });
  const sider = [
    blok(app('1.31.0')),                                                         // gyldig
    blok({ '@graph': [{ '@type': 'FAQPage' }, app('1.31.0')] }),                 // indlejret i @graph
    '<!-- "softwareVersion": "1.31.0" -->',                                      // kun en kommentar
    '<p>"softwareVersion": "1.31.0"</p>',                                        // kun broedtekst
    blok(app('1.31.0')) + '<script type="application/ld+json">{ikke json</script>', // en oedelagt blok
    blok(app('1.31.0', 'Computer MCP')),                                         // et andet produkt
    blok(app('1.31.0')) + blok(app('1.33.0')),                                   // to versioner
    '<html></html>',                                                             // ingenting
  ];
  const ud = py(`import json\nfor h in json.loads(${JSON.stringify(JSON.stringify(sider))}): print(f.side_version(h))`).split(/\r?\n/);
  assert.deepEqual(ud, ['1.31.0', '1.31.0', 'None', 'None', 'None', 'None', 'None', 'None']);
});

test('flader-ens: et npm-svar, der ikke er en version, mangler tidszone eller ligger i fremtiden, er roedt', () => {
  const ok = alle("'1.31.0'");
  assert.equal(py(`print(f.dom('latest', ${tid('2026-11-20T09:00:00+00:00')}, ${ok}, ${NU})[0])`), 'True', '«latest» er ikke en version');
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2027-11-20T12:00:00+00:00')}, ${ok}, ${NU})[0])`), 'True', 'et aar frem');
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-11-20T12:59:00+00:00')}, ${ok}, ${NU})[0])`), 'False', 'under en time frem (urforskel) er ok');
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-11-01T00:00:00')}, ${ok}, ${NU})[0])`), 'True', 'uden tidszone: roedt, ingen TypeError');
});

test('flader-ens: en flade, der ikke kan laeses, er roed ogsaa i det foerste doegn efter npm', () => {
  assert.equal(py(`print(f.dom('1.33.0', ${tid('2026-11-20T09:00:00+00:00')}, {'MCP-registret': '1.33.0', 'GitHub release': None, 'browsermcp.dev': '1.31.0'}, ${NU})[0])`), 'True');
});

test('flader-ens: en udgivelse midt i maalingen giver ikke falsk alarm, og alt ulaeseligt er roedt', () => {
  const maal = (npmSvar, flader) => py(`\nsvar = iter(${npmSvar})\nnu = ${NU}\nprint(f.maal(lambda: next(svar), lambda: ${flader}, lambda: nu)[1])`);
  const gammel = `('1.31.0', ${tid('2026-11-01T00:00:00+00:00')})`;
  const ny = `('1.33.0', ${tid('2026-11-20T09:00:00+00:00')})`;
  assert.equal(maal(`[${gammel}, ${ny}]`, alle("'1.33.0'")), 'False', 'npm skiftede, mens fladerne blev laest');
  assert.equal(maal(`[${gammel}, ${gammel}]`, alle("'1.33.0'")), 'True', 'npm staar stille: fladerne er foran');
  assert.equal(maal(`[(None, None), (None, None)]`, alle('None')), 'True', 'alle hentninger fejlede');
});

test('flader-ens: kun GitHubs API faar noeglen, og en fejlet hentning gemmer sin aarsag', () => {
  const ud = py(`
import os, io, urllib.error
os.environ['GH_TOKEN'] = 'noegle-x'
kald = []
class Svar(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False
def falsk(req, timeout=None):
    kald.append((req.full_url.split('/')[2], req.get_header('Authorization')))
    if 'npmjs' in req.full_url: raise urllib.error.HTTPError(req.full_url, 403, 'Forbidden', {}, None)
    return Svar(b'{"tag_name": "v1.31.0"}')
f.urllib.request.urlopen = falsk
f.time.sleep = lambda s: None
print(f.hent('https://api.github.com/repos/x/releases/latest', 'GitHub release'))
print(f.hent('https://registry.npmjs.org/x', 'npm'))
print(sorted(set(kald)))
print(f.GRUND)
print(' | '.join(f.dom(None, None, {}, ${NU}, f.GRUND)[1]))`).split(/\r?\n/);
  assert.equal(ud[0], "{'tag_name': 'v1.31.0'}");
  assert.equal(ud[1], 'None');
  assert.equal(ud[2], "[('api.github.com', 'Bearer noegle-x'), ('registry.npmjs.org', None)]", 'noeglen maa kun sendes til GitHubs API');
  assert.equal(ud[3], "{'npm': 'HTTP 403'}");
  assert.equal(ud[4], '✗ UMAALT: npm latest kunne ikke laeses |     aarsag: HTTP 403', 'den roede koersel skal sige aarsagen (paa egen linje)');
});

test('flader-ens: arbejdsgangen sender maalingens udfald videre og giver noeglen til maalingen', () => {
  const wf = readFileSync(join(rod, '.github/workflows/flader-ens.yml'), 'utf8');
  assert.match(wf, /id: maal\n\s+env:\n(?:\s+#[^\n]*\n)*\s+GH_TOKEN: \$\{\{ github\.token \}\}/, 'maalingen skal have GH_TOKEN');
  assert.ok(wf.includes(`"\${{ steps.maal.outcome == 'success' && 'ok' || 'roed' }}"`), 'beskeden skal faa maalingens udfald, ikke et fast «ok»');
});

// Opus' deltagennemgang (20/11, #114 R2): hele scriptet som __main__ med simulerede HTTP-svar - ledningen mellem hent_* og
// dom/maal. Uden den overlevede 8 mutanter, heraf to der genaabnede Astras fund (sidens regex, ingen ny npm-laesning).
test('flader-ens: hele scriptet med simulerede HTTP-svar', () => {
  const kode = `
import io, json, re, runpy, sys, time, urllib.request, urllib.error, datetime as d, email.message
S = json.loads(sys.argv[1]); forside = open(sys.argv[2], encoding='utf-8').read()
TAL = re.findall(r'\\b(\\d+) tools\\b', forside)[0]   # forsidens eget tal; npm-README'en har samme, medmindre scenariet siger andet
nu = d.datetime.now(d.timezone.utc); iso = lambda t: (nu - d.timedelta(hours=t)).isoformat().replace('+00:00', 'Z')
npm_kald = [0]; sov = []
class Svar(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False
def fejl(url, k, vent=None):
    h = email.message.Message()
    if vent: h['Retry-After'] = vent
    raise urllib.error.HTTPError(url, k, 'x', h, None)
def falsk(req, timeout=None):
    u = req.full_url
    if 'npmjs' in u:
        n = S['npm'][min(npm_kald[0], len(S['npm']) - 1)]; npm_kald[0] += 1
        return Svar(json.dumps({'dist-tags': n['tags'], 'time': {k: iso(v) for k, v in n['tid'].items()},
                                'readme': n.get('readme', TAL + ' tools, MIT, runs on your machine. ' + TAL + ' tools')}).encode())
    if 'modelcontextprotocol' in u:
        # 29/11 (review D): som registret selv - kun raekker, hvis navn indeholder soegeordet (uden forskel paa store og smaa
        # bogstaver), og kun naar vagten beder om version=latest. Foer svarede attrappen alt paa enhver adresse, saa en vagt,
        # der spurgte efter det forkerte navn, bestod.
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(u).query)
        soeg = (q.get('search') or [''])[0]
        if S.get('register_fejl', {}).get(soeg): fejl(u, S['register_fejl'][soeg])
        if soeg in S.get('register_raa', {}): return Svar(json.dumps(S['register_raa'][soeg]).encode())
        if q.get('version') != ['latest']: return Svar(json.dumps({'servers': [{'server': {'name': a, 'version': '0.0.1'}} for a, v in S['register']] * 2}).encode())
        return Svar(json.dumps({'servers': [{'server': {'name': a, 'version': v}} for a, v in S['register'] if soeg.lower() in a.lower()]}).encode())
    if 'api.github.com' in u:
        if S.get('github_fejl'): fejl(u, S['github_fejl'], S.get('vent'))
        if u.endswith('/releases/latest'):
            filer = S.get('filer', ['agent360-browser-mcp-%s.zip' % S['github'], 'browser-mcp-%s.mcpb' % S['github']])
            return Svar(json.dumps({'tag_name': 'v' + S['github'], 'name': 'Browser MCP ' + S['github'], 'assets': [{'name': n} for n in filer]}).encode())
        # 11/12: repoet selv (beskrivelsen)
        return Svar(json.dumps({'description': S.get('beskrivelse', 'The browser tool that can stop and ask you. %s tools, MIT.' % TAL)}).encode())
    if 'raw.githubusercontent.com' in u:
        # 11/12: organisationens profil, plugin.json og markedspladsen
        if u.endswith('/profile/README.md'):
            return Svar(S.get('profil', '| **[browser-mcp](x)** | Drives Chrome. %s tools. | y |\\n| **[computer-mcp](z)** | Mac. 32 tools. | w |' % TAL).encode())
        p = S.get('plugin', [S['github'], S['github']])
        if u.endswith('/plugin/.claude-plugin/plugin.json'): return Svar(json.dumps({'name': 'browser-mcp', 'version': p[0]}).encode())
        if u.endswith('/.claude-plugin/marketplace.json'): return Svar(json.dumps({'plugins': [{'name': 'browser-mcp', 'version': p[1]}]}).encode())
        fejl(u, 404)
    if S.get('side_fejl'): fejl(u, S['side_fejl'])
    html = re.sub(r'"softwareVersion": "[^"]+"', '"softwareVersion": "%s"' % S['side'], forside)
    if S.get('oedelaeg'): html = html.replace('"@type": "SoftwareApplication",', '"@type": "SoftwareApplication",,')
    return Svar(html.encode())
urllib.request.urlopen = falsk; time.sleep = sov.append
try:
    runpy.run_path(sys.argv[3], run_name='__main__'); ud = 0
except SystemExit as e:
    ud = e.code
print(json.dumps({'exit': ud, 'sov': sov}))`;
  const koer = (s) => {
    const r = spawnSync('python3', ['-c', kode, JSON.stringify(s), join(rod, 'docs/index.html'), SKRIPT], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    assert.equal(r.status, 0, r.stderr);
    const linjer = r.stdout.trim().split(/\r?\n/);
    return { ...JSON.parse(linjer.pop()), tekst: linjer.join('\n') };
  };
  const VOR = 'io.github.agent360dev/browser-mcp';
  const gammel = { tags: { latest: '1.31.0' }, tid: { '1.31.0': 480, modified: 480 } };
  // 0: alt ens (rigtig forside); en anden server staar foerst i registrets soegning
  const s0 = koer({ npm: [gammel], register: [['io.github.someone/browser-mcp-fork', '9.9.9'], [VOR, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s0.exit, 0, s0.tekst);
  // 1: npm skifter mellem foerste og anden laesning (en udgivelse midt i maalingen)
  const s1 = koer({ npm: [gammel, { tags: { latest: '1.33.0' }, tid: { '1.31.0': 480, '1.33.0': 1, modified: 1 } }],
    register: [[VOR, '1.33.0']], github: '1.33.0', side: '1.33.0' });
  assert.equal(s1.exit, 0, s1.tekst);
  // 2: siden glemt i 20 dage, mens npm-metadata blev aendret for 2 timer siden (en next-version)
  const s2 = koer({ npm: [{ tags: { latest: '1.31.0', next: '1.34.0-beta.1' }, tid: { '1.31.0': 480, '1.34.0-beta.1': 2, modified: 2 } }],
    register: [[VOR, '1.31.0']], github: '1.31.0', side: '1.30.0' });
  assert.equal(s2.exit, 1, s2.tekst);
  assert.match(s2.tekst, /✗ browsermcp\.dev viser 1\.30\.0/);
  // 3: sidens ld+json er oedelagt, men versionsteksten staar der stadig
  const s3 = koer({ npm: [gammel], register: [[VOR, '1.31.0']], github: '1.31.0', side: '1.31.0', oedelaeg: true });
  assert.equal(s3.exit, 1, s3.tekst);
  assert.match(s3.tekst, /✗ UMAALT: browsermcp\.dev kunne ikke laeses\s*\n\s*aarsag: ingen gyldig ld\+json/);
  // 4: siden svarer 503, GitHub ratebegraenser med Retry-After 7
  const s4 = koer({ npm: [gammel], register: [[VOR, '1.31.0']], github: '1.31.0', side: '1.31.0', side_fejl: 503, github_fejl: 429, vent: '7' });
  assert.equal(s4.exit, 1, s4.tekst);
  assert.match(s4.tekst, /browsermcp\.dev kunne ikke laeses\s*\n\s*aarsag: HTTP 503/);
  assert.match(s4.tekst, /GitHub release kunne ikke laeses\s*\n\s*aarsag: HTTP 429/);
  assert.ok(s4.sov.includes(7), 'Retry-After skal respekteres: ' + JSON.stringify(s4.sov));
  // 5 (26/11): forsiden lover sit tal, npm latest's README (udgivet for 20 dage siden) har et andet - alle versioner ens
  const s5 = koer({ npm: [{ ...gammel, readme: '3 tools, MIT' }], register: [[VOR, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s5.exit, 1, s5.tekst);
  assert.match(s5.tekst, /✗ vaerktoejstal paa browsermcp\.dev viser \d+ tools \(npm latest har 3\)/);
  // 6-9 (29/11): organisationen skiftede navn; registret kender os under det gamle, til en version er udgivet under det nye.
  // Maalt 29/11 15.51 UTC: vagten ledte kun efter det nye navn og blev roed med «MCP-registret kunne ikke laeses» (#140).
  const FOER = 'io.github.Agent360dk/browser-mcp';
  // 6: kun det gamle navn staar i registret -> dets version taeller
  const s6 = koer({ npm: [gammel], register: [['io.github.someone/browser-mcp-fork', '9.9.9'], [FOER, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s6.exit, 0, s6.tekst);
  assert.match(s6.tekst, /✓ MCP-registret 1\.31\.0/);
  // 7: begge navne staar der -> det nye vinder (det gamle bliver staaende paa den sidste version foer navneskiftet)
  const s7 = koer({ npm: [{ tags: { latest: '1.34.0' }, tid: { '1.34.0': 480, modified: 480 } }], register: [[FOER, '1.33.0'], [VOR, '1.34.0']], github: '1.34.0', side: '1.34.0' });
  assert.equal(s7.exit, 0, s7.tekst);
  assert.match(s7.tekst, /✓ MCP-registret 1\.34\.0/);
  // 7b: det nye navn findes, men er bagud -> roed paa det nye navns version, ikke groen paa det gamles
  const s7b = koer({ npm: [gammel], register: [[FOER, '1.31.0'], [VOR, '1.30.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s7b.exit, 1, s7b.tekst);
  assert.match(s7b.tekst, /✗ MCP-registret viser 1\.30\.0/);
  // 8: ingen af navnene -> UMAALT med aarsagen (aldrig groen)
  const s8 = koer({ npm: [gammel], register: [['io.github.someone/browser-mcp-fork', '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s8.exit, 1, s8.tekst);
  assert.match(s8.tekst, /✗ UMAALT: MCP-registret kunne ikke laeses\s*\n\s*aarsag: hverken io\.github\.agent360dev\/browser-mcp eller io\.github\.Agent360dk\/browser-mcp/);
  // 9: to latest-raekker for det gamle navn -> UMAALT
  const s9 = koer({ npm: [gammel], register: [[FOER, '1.31.0'], [FOER, '1.30.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s9.exit, 1, s9.tekst);
  assert.match(s9.tekst, /✗ UMAALT: MCP-registret kunne ikke laeses\s*\n\s*aarsag: 2 latest-raekker/);
  // 10-14 (review D 29/11): reglerne, de foerste proever ikke kunne vaelte
  // 10: registret fejler paa det NYE navn, det gamle ville have svaret -> UMAALT, ikke groen paa reserven
  const s10 = koer({ npm: [gammel], register: [[FOER, '1.31.0']], register_fejl: { [VOR]: 503 }, github: '1.31.0', side: '1.31.0' });
  assert.equal(s10.exit, 1, s10.tekst);
  assert.match(s10.tekst, /✗ UMAALT: MCP-registret kunne ikke laeses\s*\n\s*aarsag: HTTP 503/);
  // 11: to latest-raekker for det NYE navn -> UMAALT, ikke reserve
  const s11 = koer({ npm: [gammel], register: [[VOR, '1.31.0'], [VOR, '1.30.0'], [FOER, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s11.exit, 1, s11.tekst);
  assert.match(s11.tekst, /aarsag: 2 latest-raekker for io\.github\.agent360dev\/browser-mcp/);
  // 12: en anden server, hvis navn BEGYNDER med vores nye navn, taeller ikke som os (reserven bruges, og dens version taeller)
  const s12 = koer({ npm: [gammel], register: [[VOR + '-other', '9.9.9'], ['io.github.AGENT360DEV/browser-mcp', '9.9.9'], [FOER, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s12.exit, 0, s12.tekst);
  assert.match(s12.tekst, /✓ MCP-registret 1\.31\.0/);
  // 13: et 200-svar uden servers-liste paa det nye navn er ikke «navnet findes ikke»
  const s13 = koer({ npm: [gammel], register: [[FOER, '1.31.0']], register_raa: { [VOR]: { error: 'overloaded' } }, github: '1.31.0', side: '1.31.0' });
  assert.equal(s13.exit, 1, s13.tekst);
  assert.match(s13.tekst, /aarsag: uventet svar uden servers-liste/);
  // 14: flere sider uden vores raekke paa det nye navn -> UMAALT (raekken kan staa paa naeste side)
  const s14 = koer({ npm: [gammel], register: [[FOER, '1.31.0']], register_raa: { [VOR]: { servers: [], metadata: { nextCursor: 'x' } } }, github: '1.31.0', side: '1.31.0' });
  assert.equal(s14.exit, 1, s14.tekst);
  assert.match(s14.tekst, /aarsag: registrets svar for io\.github\.agent360dev\/browser-mcp har flere sider/);
  // 15-17 (genreview D): en raekke uden gyldig version eller med en uventet form er UMAALT med aarsag - ikke reserve, ikke et crash
  const s15 = koer({ npm: [gammel], register: [[VOR, 'latest'], [FOER, '1.31.0']], github: '1.31.0', side: '1.31.0' });
  assert.equal(s15.exit, 1, s15.tekst);
  assert.match(s15.tekst, /aarsag: io\.github\.agent360dev\/browser-mcp har ingen gyldig version \('latest'\)/);
  const s15b = koer({ npm: [gammel], register: [[FOER, '1.31.0']], register_raa: { [VOR]: { servers: [{ server: { name: VOR, version: 133 } }] } }, github: '1.31.0', side: '1.31.0' });
  assert.equal(s15b.exit, 1, s15b.tekst);
  assert.match(s15b.tekst, /aarsag: io\.github\.agent360dev\/browser-mcp har ingen gyldig version \(133\)/);
  for (const raa of [{ servers: [{ server: 'x' }] }, { servers: [null, 7, 'x'] }, { servers: [], metadata: 'x' }]) {
    const s = koer({ npm: [gammel], register: [[FOER, '1.31.0']], register_raa: { [VOR]: raa }, github: '1.31.0', side: '1.31.0' });
    assert.equal(s.exit, 1, JSON.stringify(raa) + '\n' + s.tekst);
    assert.match(s.tekst, /✗ UMAALT: MCP-registret kunne ikke laeses\s*\n\s*aarsag: uventet form paa registrets raekker/, JSON.stringify(raa));
  }
  // 18-22 (11/12, plan 0.9): de fire nye flader. Maalt 11/12 00.2x: beskrivelsen og profilen sagde 41 tools, 1.35.0 har 47,
  // og udgivelsen havde kun zip'en, saa Gemini-kommandoen hentede den forkerte fil.
  const ok = { npm: [gammel], register: [[VOR, '1.31.0']], github: '1.31.0', side: '1.31.0' };
  const s18 = koer({ ...ok, beskrivelse: 'The browser tool. 41 tools, MIT.', profil: '| **[browser-mcp](x)** | 41 tools. |\n| **[computer-mcp](z)** | 32 tools. |' });
  assert.equal(s18.exit, 1, s18.tekst);
  assert.match(s18.tekst, /✗ vaerktoejstal i GitHub-beskrivelsen viser 41 tools \(npm latest har \d+\)/);
  assert.match(s18.tekst, /✗ vaerktoejstal i organisationens profil viser 41 tools \(npm latest har \d+\)/);
  assert.match(s0.tekst, /✓ vaerktoejstal i organisationens profil 1\.31\.0/, 'Computer MCP\'s 32 i samme profil maa ikke taelle');
  const s19 = koer({ ...ok, plugin: ['1.31.0', '1.30.3'] });
  assert.equal(s19.exit, 1, s19.tekst);
  assert.match(s19.tekst, /✗ Claude Code-plugin viser plugin\.json 1\.31\.0, markedspladsen 1\.30\.3/);
  const s20 = koer({ ...ok, plugin: ['1.30.3', '1.30.3'] });
  assert.equal(s20.exit, 1, s20.tekst);
  assert.match(s20.tekst, /✗ Claude Code-plugin viser 1\.30\.3, men npm latest er 1\.31\.0/);
  const s21 = koer({ ...ok, filer: ['agent360-browser-mcp-1.31.0.zip'] });
  assert.equal(s21.exit, 1, s21.tekst);
  assert.match(s21.tekst, /✗ Gemini-installationen viser 1 fil\(er\) paa v1\.31\.0 uden browser-mcp-1\.31\.0\.mcpb/);
  // 22: profilen uden en browser-mcp-raekke er UMAALT med aarsag, aldrig groen
  const s22 = koer({ ...ok, profil: '| **[computer-mcp](z)** | 32 tools. |' });
  assert.equal(s22.exit, 1, s22.tekst);
  assert.match(s22.tekst, /✗ UMAALT: vaerktoejstal i organisationens profil kunne ikke laeses\s*\n\s*aarsag: ingen entydig browser-mcp-raekke/);
  assert.equal(s0.exit, 0, 'alle fire nye flader er groenne, naar de er ens: ' + s0.tekst);
});

test('flader-ens: en fejlaarsag, der skifter fra dag til dag, giver ikke en ny besked hver morgen', () => {
  const wf = readFileSync(join(rod, '.github/workflows/flader-ens.yml'), 'utf8');
  const m = wf.match(/sed -E 's\/(.+?)\/\/'/);
  assert.ok(m, 'arbejdsgangens filter (sed -E) blev ikke fundet');
  const filter = (s) => s.split(/\r?\n/).filter((l) => l.includes('✗')).map((l) => l.replace(new RegExp(m[1], 'g'), '')).join('\n');
  const linjer = (grund) => py(`print('\\n'.join(f.dom('1.31.0', ${tid('2026-11-01T00:00:00+00:00')}, {'MCP-registret': None, 'GitHub release': '1.31.0', 'browsermcp.dev': '1.31.0'}, ${NU}, {'MCP-registret': ${JSON.stringify(grund)}})[1]))`);
  const a = linjer('HTTP 503'), b = linjer('URLError');
  assert.notEqual(a, b, 'aarsagen skal staa i koerslens tekst (ellers maaler proeven intet)');
  assert.match(a, /aarsag: HTTP 503/);
  assert.equal(filter(a), filter(b), 'fundet efter arbejdsgangens filter skal vaere ens, ellers kommer en ny besked hver morgen');
});

// 26/11-2026: siden lovede 41 tools (1.33), npm og butikken havde 40 (1.31.0), og vagten var groen, fordi sidens
// softwareVersion stadig sagde 1.31.0. Vaerktoejstallet paa siden holdes nu op mod tallet i npm latest's README.
test('flader-ens: sidens vaerktoejstal skal vaere npm latest\'s, ellers roed efter 1 dag', () => {
  assert.equal(py(`print(f.vaerktoejstal('41 tools, MIT. ... 41 tools'))`), '41');
  assert.equal(py(`print(f.vaerktoejstal('40 tools og 41 tools'))`), 'None', 'to forskellige tal er ukendt, ikke et valg');
  assert.equal(py(`print(f.tal_flade(41, 41, '1.33.0'))`), '1.33.0');
  const siden41 = `{**${alle("'1.31.0'")}, f.TAL_NAVN: f.tal_flade(41, 40, '1.31.0')}`;
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-10-29T12:00:00+00:00')}, ${siden41}, ${NU})[0])`), 'True');
  assert.equal(py(`print(f.dom('1.33.0', ${tid('2026-11-20T09:00:00+00:00')}, {**${alle("'1.33.0'")}, f.TAL_NAVN: f.tal_flade(41, 40, '1.33.0')}, ${NU})[0])`), 'False', 'under udgivelsen (3 timer)');
  assert.equal(py(`print(f.dom('1.31.0', ${tid('2026-10-29T12:00:00+00:00')}, {**${alle("'1.31.0'")}, f.TAL_NAVN: f.tal_flade(None, 40, '1.31.0')}, ${NU})[0])`), 'True', 'ukendt tal er roedt');
  const kilde = readFileSync(SKRIPT, 'utf8');
  assert.match(kilde, /def hent_flader\(\):[\s\S]*?TAL_NAVN: tal[,}]/, 'hent_flader skal maale vaerktoejstallet');
});
