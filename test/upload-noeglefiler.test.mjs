/**
 * 1.36.1 (K10 + K9): upload afviser nøglefiler efter NAVN, og en arbejdsmappe, der er filsystemets rod, gør ikke vagten til et ja for alt.
 *
 * K10 (konkurrenter: Claude in Chrome nægter .env, .pem, .key og alt under .ssh): en kodeagents arbejdsmappe er repoet, og dér ligger
 * .env. En side med skjulte instruktioner kan få agenten til at uploade den. Vagten kendte arbejdsmappe, realpath og hardlinks, men
 * ingen navne. Nu: `.env` og `.env.*`, `.envrc`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.npmrc`, `.netrc` og alt under en mappe `.ssh`,
 * `.aws` eller `.gnupg` - uanset om filen findes, og også gennem et link (notes.txt -> .env), på den ægte sti.
 * (Gennemgangen af 1bc67db0 tilføjede `.envrc`, `.netrc`, `*.p12` og `*.pfx`.)
 *
 * K9 (konkurrenter, fund 4-fyld-udvid): `inde(p, r)` med roden «/» gør alle absolutte stier «inde». En rod som arbejdsmappe begrænser
 * ingenting, så upload og gem-stier (skærmbillede, PDF, optagelse) afvises med en tekst, der siger det.
 *
 * Proven starter den AEGTE server (hjælperen aegte-server.mjs) med en falsk, gammel udvidelse, der optager hvad serveren sender videre.
 * En afvisning er bevist ved at INTET når udvidelsen; de positive kontroller viser, at en almindelig fil stadig sendes.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, symlinkSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const INSTANS = '0123456789abcdef';

/** En server med arbejdsmappen `cwd`, en falsk udvidelse (før 1.35, så ingen parring) og det, der blev sendt til den. */
async function medServer(cwd, brug) {
  const s = await startServer({ cwd, hjem: nytHjem() });
  const { port, foerste } = await s.bind();
  const u = await new FalskUdvidelse({ port, auto: false, instans: INSTANS }).forbind();
  u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: { ok: true } }); });
  u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: INSTANS, profile: null });
  await venteTil(() => s.log().includes('Chrome extension connected'));
  await foerste;
  try { return await brug(s, u); } finally { await s.stop(); u.luk(); }
}
/** De kommandoer af den slags, udvidelsen fik (de, der ikke er list_tabs). */
const sendt = (u, metode) => u.kommandoer.filter((k) => k.method === metode);
const tekstAf = (r) => r.dele[0] ?? r.tekst;

const arbejd = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-noegle-')));
after(() => { rmSync(arbejd, { recursive: true, force: true }); });
for (const d of ['.ssh', '.aws', '.gnupg', 'sub']) mkdirSync(join(arbejd, d), { recursive: true });
const filer = {
  '.env': 'A=1', '.env.local': 'A=1', '.env.production': 'A=1', '.ENV': 'A=1', 'server.pem': 'x', 'id.key': 'x', 'CERT.PEM': 'x', 'KEY.KEY': 'x',
  '.npmrc': 'x', '.ssh/id_rsa': 'x', '.aws/credentials': 'x', '.gnupg/pubring.kbx': 'x', 'sub/.env': 'x',
  '.envrc': 'x', '.netrc': 'x', 'cert.p12': 'x', 'cert.pfx': 'x', 'CERT.P12': 'x', 'KEY.PFX': 'x', '.ENVRC': 'x', '.NetRC': 'x', 'sub/.netrc': 'x',
  // almindelige filer, der ligner navnene uden at være dem
  'egen.txt': 'OK', 'environment.txt': 'OK', 'monkey.txt': 'OK', 'notes.key.txt': 'OK', 'pem.txt': 'OK', 'sub/anden.txt': 'OK',
  'envrc.txt': 'OK', 'netrc.txt': 'OK', 'p12.txt': 'OK', 'pfx.txt': 'OK', 'cert.p12.txt': 'OK', 'netrc': 'OK',
};
for (const [n, t] of Object.entries(filer)) writeFileSync(join(arbejd, n), t);
symlinkSync(join(arbejd, '.env'), join(arbejd, 'notes.txt'));        // et uskyldigt navn, der peger på .env
symlinkSync(join(arbejd, '.ssh'), join(arbejd, 'sub', 'ssh-link'));  // en mappe-genvej til .ssh

describe('K10: nøglefiler afvises efter navn', { concurrency: 2 }, () => {
  const AFVIST = ['.env', '.env.local', '.env.production', '.ENV', 'server.pem', 'id.key', 'CERT.PEM', 'KEY.KEY', '.npmrc',
    '.ssh/id_rsa', '.aws/credentials', '.gnupg/pubring.kbx', 'sub/.env', 'notes.txt', 'sub/ssh-link/id_rsa',
    '.envrc', '.netrc', 'cert.p12', 'cert.pfx', 'CERT.P12', 'KEY.PFX', '.ENVRC', '.NetRC', 'sub/.netrc'];
  const OK = ['egen.txt', 'environment.txt', 'monkey.txt', 'notes.key.txt', 'pem.txt', 'sub/anden.txt',
    'envrc.txt', 'netrc.txt', 'p12.txt', 'pfx.txt', 'cert.p12.txt', 'netrc'];

  test('hver nøglefil afvises, intet når udvidelsen, og svaret er en fejl med navnet som grund', { timeout: 120000 }, async () => {
    await medServer(arbejd, async (s, u) => {
      for (const f of AFVIST) {
        const r = await s.kald('browser_upload_file', { selector: 'input', files: [f] });
        assert.equal(r.isError, true, `${f} blev ikke afvist: ${r.tekst.slice(0, 200)}`);
        assert.match(tekstAf(r), /cannot be uploaded\. Its name or folder marks it as a key or credentials file/, `${f}: ${tekstAf(r).slice(0, 200)}`);
        // drop_file har samme vej
        const d = await s.kald('browser_drop_file', { selector: 'input', files: [f] });
        assert.equal(d.isError, true, `drop_file: ${f} blev ikke afvist`);
      }
      assert.equal(sendt(u, 'upload_file').length + sendt(u, 'drop_file').length, 0, 'en nøglefil nåede udvidelsen');
    });
  });

  test('også en fil, der ikke findes: afvisningen røber intet om mappen', { timeout: 60000 }, async () => {
    await medServer(arbejd, async (s, u) => {
      const r = await s.kald('browser_upload_file', { selector: 'input', files: ['findes-ikke/.env'] });
      assert.equal(r.isError, true);
      assert.match(tekstAf(r), /marks it as a key or credentials file/, tekstAf(r));
      for (const navn of ['.env', '.envrc', '*.pem', '*.key', '*.p12', '*.pfx', '.npmrc', '.netrc', '.ssh', '.aws', '.gnupg']) {
        assert.ok(tekstAf(r).includes(navn), `afvisningen nævner ikke ${navn}: ${tekstAf(r)}`);
      }
      assert.doesNotMatch(tekstAf(r), /does not exist/);
      assert.equal(sendt(u, 'upload_file').length, 0);
    });
  });

  test('positiv kontrol: almindelige filer med lignende navne sendes stadig videre', { timeout: 120000 }, async () => {
    await medServer(arbejd, async (s, u) => {
      for (const f of OK) {
        const r = await s.kald('browser_upload_file', { selector: 'input', files: [f] });
        assert.equal(r.isError, false, `${f} blev afvist: ${tekstAf(r).slice(0, 200)}`);
      }
      assert.equal(sendt(u, 'upload_file').length, OK.length, `kun ${sendt(u, 'upload_file').length} af ${OK.length} nåede udvidelsen`);
      assert.deepEqual(sendt(u, 'upload_file').map((k) => k.params.files[0]), OK.map((f) => realpathSync.native(join(arbejd, f))));
    });
  });
});

describe('K9: filsystemets rod som arbejdsmappe er ikke et ja til alt', { concurrency: 2 }, () => {
  // Platformens egen rod: «/» på mac og Linux, «C:\» (eller hvad drevet hedder) på Windows - roden af den sti, målet ligger på.
  const roden = parse(arbejd).root;

  test('upload af en almindelig fil afvises og siger hvorfor; intet når udvidelsen', { timeout: 60000 }, async () => {
    await medServer(roden, async (s, u) => {
      const r = await s.kald('browser_upload_file', { selector: 'input', files: [join(arbejd, 'egen.txt')] });
      assert.equal(r.isError, true, `blev ikke afvist med arbejdsmappen ${roden}: ${tekstAf(r).slice(0, 200)}`);
      assert.match(tekstAf(r), /The working directory is the file system root/, tekstAf(r));
      assert.equal(sendt(u, 'upload_file').length, 0, 'filen nåede udvidelsen');
    });
  });

  test('gem-stierne (skærmbillede og PDF) afvises med samme tekst, før Chrome laver noget', { timeout: 60000 }, async () => {
    await medServer(roden, async (s, u) => {
      const ud = join(arbejd, 'sub', 'rod.png');
      const sb = await s.kald('browser_screenshot', { path: ud });
      assert.equal(sb.isError, true, tekstAf(sb).slice(0, 200));
      assert.match(tekstAf(sb), /The working directory is the file system root/, tekstAf(sb));
      const pdf = await s.kald('browser_pdf', { path: join(arbejd, 'sub', 'rod.pdf') });
      assert.equal(pdf.isError, true, tekstAf(pdf).slice(0, 200));
      assert.match(tekstAf(pdf), /The working directory is the file system root/, tekstAf(pdf));
      assert.equal(sendt(u, 'screenshot').length + sendt(u, 'pdf').length, 0, 'et kald nåede udvidelsen, selv om stien var afvist');
    });
  });

  test('positiv kontrol: i en almindelig mappe virker samme upload', { timeout: 60000 }, async () => {
    await medServer(arbejd, async (s, u) => {
      const r = await s.kald('browser_upload_file', { selector: 'input', files: [join(arbejd, 'egen.txt')] });
      assert.equal(r.isError, false, tekstAf(r).slice(0, 200));
      assert.equal(sendt(u, 'upload_file').length, 1);
    });
  });
});
