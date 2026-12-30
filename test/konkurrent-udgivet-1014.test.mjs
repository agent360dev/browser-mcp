import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const script = 'scripts/konkurrent-vagt.py';
function probe(version = '1.17.0', releasedTool = false) {
  const code = `
import importlib.util, json, os, socket, sys, tempfile
sys.stdout.reconfigure(encoding='utf-8'); sys.stderr.reconfigure(encoding='utf-8')
spec = importlib.util.spec_from_file_location('guard', sys.argv[1])
m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
def no_net(*a, **k): raise AssertionError('network forbidden')
socket.create_connection = no_net
calls = []
base = '## navigate_page\\n## take_screenshot\\n'
other = 'browser_click leverage your logged-in sessions its own tab group'
def fetch(url):
    calls.append(url)
    if url == 'https://registry.npmjs.org/chrome-devtools-mcp/latest':
        return json.dumps({'version': json.loads(sys.argv[2])})
    if 'ChromeDevTools/chrome-devtools-mcp/' in url:
        if '/main/' in url: return base + '## performance_analyze_custom_track\\n'
        if '/v' + str(json.loads(sys.argv[2])) + '/docs/tool-reference.md' in url:
            return base + ('## performance_analyze_custom_track\\n' if sys.argv[3] == 'yes' else '')
        raise AssertionError('unexpected version URL: ' + url)
    return other
m.hent = fetch
m.EGNE_TAL = []
with tempfile.TemporaryDirectory() as d:
    m.PIN = os.path.join(d, 'pin.json')
    pin = {name: {'vaerktoejer': m.vaerktoejer(base if name == 'chrome-devtools-mcp' else other), 'citater': {c: m.kontekst(other, c) for k, c, _ in m.CITATER if k == name}} for name in m.KILDER}
    with open(m.PIN, 'w', encoding='utf-8') as f: json.dump(pin, f)
    try:
        status = m.main()
    finally:
        print('CALLS=' + json.dumps(calls))
    sys.exit(status)
`;
  return spawnSync('python3', ['-c', code, script, JSON.stringify(version), releasedTool ? 'yes' : 'no'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
}

test('F4: an unreleased tool on main does not make the released-version guard red', () => {
  const r = probe();
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /\/v1\.17\.0\/docs\/tool-reference\.md/);
  assert.doesNotMatch(r.stdout, /chrome-devtools-mcp\/main\//);
});

test('F4: a new released tool makes the guard red, including a later release', () => {
  for (const version of ['1.17.0', '1.18.2']) {
    const r = probe(version, true);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /NYE vaerktoejer.*performance_analyze_custom_track/);
    assert.ok(r.stdout.includes(`/v${version}/docs/tool-reference.md`));
  }
});

test('F4: missing or malformed release metadata never falls back to main', () => {
  for (const version of [null, '', 'main', '../main', '1.2.3/../../main']) {
    const r = probe(version);
    assert.notEqual(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /chrome-devtools-mcp\/main\//);
    assert.match(r.stdout + r.stderr, /version|udgiv/i);
  }
});
