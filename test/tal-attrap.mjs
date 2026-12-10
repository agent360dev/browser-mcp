// Lokal HTTP-attrap uden sockets: hele scriptet koeres med rigtige CLI-argumenter og exitkode.
// Kun transporten erstattes; JSON-laesning, selvtest og dom er scriptets egne.
// status: et tal (alle kald), null (netfejl) eller en liste, ét element pr. kald (det sidste gentages).
// time.sleep er slaaet fra, saa genforsoeg ikke venter i proeven. Omdirigeringer proeves for sig (tal-frisk.test.mjs).
import { spawn } from 'node:child_process';

export async function medTal(svar, fn, status = 200) {
  const kald = [];
  const kode = `import io, json, runpy, socket, sys, time, urllib.request, urllib.error
attrap = json.loads(sys.argv[1])
sys.argv = sys.argv[2:]
kald = []
time.sleep = lambda s: None
class Svar(io.BytesIO):
    status = 200
def aabn(req, *a, **k):
    url = req.full_url if hasattr(req, 'full_url') else req
    kald.append(url)
    if url != 'https://gustavlouv.com/tal.json':
        raise AssertionError('uventet kilde: ' + url)
    liste = attrap['status'] if isinstance(attrap['status'], list) else [attrap['status']]
    status = liste[min(len(kald), len(liste)) - 1]
    if status is None:
        raise urllib.error.URLError('lokal attrap: netfejl')
    if status >= 300:
        raise urllib.error.HTTPError(url, status, 'attrap', {}, None)
    svar = Svar(attrap['svar'].encode('utf-8'))
    svar.status = status
    return svar
def intet_net(*a, **k):
    raise AssertionError('net er forbudt i proeven')
socket.create_connection = intet_net
urllib.request.urlopen = aabn
urllib.request.OpenerDirector.open = lambda self, *a, **k: aabn(*a, **k)
try:
    runpy.run_path(sys.argv[0], run_name='__main__')
finally:
    print('ATTRAP_KALD:' + json.dumps(kald), file=sys.stderr)
`;
  const attrap = async (args) => {
    const r = await python(['-c', kode, JSON.stringify({ status, svar: typeof svar === 'string' ? svar : JSON.stringify(svar) }), ...args]);
    r.stderr = r.stderr.replace(/^ATTRAP_KALD:(.*)\n/gm, (_, json) => { kald.push(...JSON.parse(json)); return ''; });
    return r;
  };
  return fn(attrap, kald);
}

export function python(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('python3', args, { env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' } });
    let stdout = '', stderr = '';
    p.stdout.on('data', (s) => { stdout += s; });
    p.stderr.on('data', (s) => { stderr += s; });
    p.on('error', reject);
    p.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
