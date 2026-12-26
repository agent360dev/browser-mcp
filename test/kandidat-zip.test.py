import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/kandidat-zip.py'
VERSION = '1.36.0'
FILES = {'manifest.json': b'{"version":"1.36.0"}', 'assets/fixture.js': b'// fixture\n'}


def run(args, cwd=None, env=None, check=True):
    return subprocess.run(args, cwd=cwd, env=env, check=check, text=True, capture_output=True)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class CandidateZip(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / 'kilde'
        self.repo.mkdir()
        run(['git', 'init', '--template=', '-b', 'main'], self.repo)
        for name, value in FILES.items():
            dest = self.repo / 'extension' / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(value)
        run(['git', 'add', '.'], self.repo)
        run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
             '-c', 'commit.gpgsign=false', 'commit', '-m', 'Fixture'], self.repo)
        self.sha = run(['git', 'rev-parse', 'HEAD'], self.repo).stdout.strip()
        self.zip = self.root / 'candidate.zip'
        self.extract = self.root / 'verified'

    def command(self, action, *options):
        return run([sys.executable, SCRIPT, action, '--repo', self.repo, '--source-sha', self.sha,
                    '--version', VERSION, '--zip', self.zip, *options], check=False)

    def build_at(self, year):
        # zipfile.writestr(name, ...) implicitly reads wall time. Force distant clocks.
        program = '''
import runpy, sys, time
path, year, *args = sys.argv[1:]
time.localtime = lambda *unused: (int(year), 6, 6, 6, 6, 6, 0, 0, 0)
sys.argv = [path, *args]
runpy.run_path(path, run_name="__main__")
'''
        return run([sys.executable, '-c', program, SCRIPT, str(year), 'build', '--repo', self.repo,
                    '--source-sha', self.sha, '--version', VERSION, '--zip', self.zip], check=False)

    def verify(self, sha256=None):
        return self.command('verify', '--sha256', sha256 or digest(self.zip),
                            '--artifact', 'fixture-52', '--extract', self.extract)

    def bad_zip(self, files):
        with warnings.catch_warnings(), zipfile.ZipFile(self.zip, 'w') as archive:
            warnings.simplefilter('ignore', UserWarning)
            for name, data in files:
                archive.writestr(name, data)

    def test_exact_archive_unpack_and_deterministic_rebuild(self):
        self.assertEqual(self.build_at(2000).returncode, 0)
        expected = digest(self.zip)
        self.zip.unlink()
        (self.repo / 'extension/assets/fixture.js').write_bytes(b'dirty checkout')
        self.assertEqual(self.build_at(2070).returncode, 0)
        self.assertEqual(expected, digest(self.zip))
        proof = self.verify()
        self.assertEqual(proof.returncode, 0, proof.stderr)
        self.assertEqual(json.loads(proof.stdout), {
            'artifact': 'fixture-52', 'version': VERSION, 'source_sha': self.sha,
            'zip': self.zip.name, 'bytes': self.zip.stat().st_size, 'sha256': expected,
            'extract': str(self.extract.resolve()), 'file_parity': 'verified', 'live': 'unmeasured',
        })
        for name, value in FILES.items():
            self.assertEqual((self.extract / name).read_bytes(), value)
        self.assertEqual(self.verify().returncode, 1)
        self.assertEqual((self.extract / 'assets/fixture.js').read_bytes(), FILES['assets/fixture.js'])

    def test_changed_bytes_under_original_digest(self):
        self.assertEqual(self.command('build').returncode, 0)
        sha256 = digest(self.zip)
        self.zip.write_bytes(self.zip.read_bytes() + b'mutation')
        proof = self.verify(sha256)
        self.assertEqual(proof.returncode, 1)
        self.assertIn('SHA-256 afviger', proof.stderr)
        self.assertFalse(self.extract.exists())

    def test_mutated_contents_under_matching_digest(self):
        manifest, fixture = FILES.items()
        symlink = zipfile.ZipInfo(fixture[0])
        symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        cases = {
            'missing': ([manifest], 'manglende'),
            'changed': ([manifest, (fixture[0], b'A' * len(fixture[1]))], 'afviger fra kilden'),
            'version': ([(manifest[0], b'{"version":"1.35.0"}'), fixture], 'afviger fra kilden'),
            'extra': ([manifest, fixture, ('extra.js', b'x')], 'ekstra'),
            'duplicate': ([manifest, fixture, fixture], 'dubleret'),
            'traversal': ([manifest, fixture, ('../escaped', b'x')], 'ugyldig ZIP-sti'),
            'symlink': ([manifest, (symlink, fixture[1])], 'ugyldig ZIP-fil'),
        }
        for label, (items, message) in cases.items():
            with self.subTest(case=label):
                self.bad_zip(items)
                proof = self.verify()
                self.assertEqual(proof.returncode, 1)
                self.assertIn(message, proof.stderr)
                self.assertFalse(self.extract.exists())
                self.assertFalse((self.root / 'escaped').exists())

    def test_wrong_version_and_unknown_commit(self):
        proof = self.command('build', '--version', '1.35.0')
        self.assertEqual(proof.returncode, 1)
        self.assertIn('manifestversion', proof.stderr)
        self.sha = '0' * 40
        self.assertEqual(self.command('build').returncode, 1)
        self.assertFalse(self.zip.exists())

    def test_workflow_build_and_upload_handoff(self):
        workflow = ROOT / '.github/workflows/udgivelse.yml'
        config = run(['ruby', '-rjson', '-ryaml', '-e',
                      'puts JSON.generate(YAML.load_file(ARGV[0]).fetch("jobs"))', workflow])
        jobs = json.loads(config.stdout)
        control = jobs['zip-kontrol']
        release = jobs['udgiv']
        self.assertNotIn('environment', control)
        self.assertNotIn('secrets.', json.dumps(control))
        self.assertEqual(control['permissions'], {'contents': 'read'})
        self.assertIn('zip-kontrol', release['needs'])
        self.assertIn("needs.zip-kontrol.result == 'success'", release['if'])
        self.assertEqual(release['environment'], "${{ inputs.ship && 'udgivelse' || '' }}")
        checkout, source_guard = release['steps'][:2]
        self.assertTrue(checkout['uses'].startswith('actions/checkout@'))
        self.assertEqual(checkout['with']['ref'], "${{ inputs.genoptag && needs.kandidat.outputs.sha || '' }}")
        self.assertEqual(source_guard['env']['SOURCE_SHA'], '${{ needs.kandidat.outputs.sha }}')
        env = dict(os.environ, SOURCE_SHA=self.sha)
        run(['bash', '-c', source_guard['run']], self.repo, env)
        self.assertEqual(run(['git', 'branch', '--show-current'], self.repo).stdout.strip(), 'main')
        for wrong_sha in ('0' * 40, ''):
            mismatch = run(['bash', '-c', source_guard['run']], self.repo,
                           dict(env, SOURCE_SHA=wrong_sha), check=False)
            self.assertEqual(mismatch.returncode, 1)
            self.assertIn('matcher ikke den testede kandidat', mismatch.stdout)
        run(['git', 'checkout', '--detach', self.sha], self.repo)
        run(['bash', '-c', source_guard['run']], self.repo, env)
        self.assertEqual(run(['git', 'branch', '--show-current'], self.repo).stdout.strip(), '')
        report = next(s for s in control['steps'] if s.get('name') == 'Registrer artefakt-id og live-status')
        status = run(['bash', '-c', report['run']], env=dict(os.environ, ARTIFACT_ID='123')).stdout
        self.assertIn('ZIP-filparitet: VERIFICERET\n', status)
        self.assertIn('Browser-liveprøve: UMÅLT\n', status)
        step = next(s for s in control['steps'] if s.get('id') == 'zip')
        (self.root / 'kontrol').symlink_to(ROOT, target_is_directory=True)
        env = dict(os.environ, VERSION=VERSION, SOURCE_SHA=self.sha, RUNNER_TEMP=str(self.root),
                   GITHUB_OUTPUT=str(self.root / 'outputs'), GITHUB_RUN_ID='20',
                   GITHUB_RUN_ATTEMPT='2', CANDIDATE_ATTEMPT='1', CONTROL_SHA='a' * 40)
        result = run(['bash', '-c', step['run']], self.root, env)
        proof = json.loads(result.stdout)
        zip_path = self.root / 'indsendelse' / proof['zip']
        self.assertEqual(proof['sha256'], digest(zip_path))
        self.assertEqual(proof['live'], 'unmeasured')
        self.assertEqual((self.root / 'outputs').read_text(), f'sha256={proof["sha256"]}\nattempt=2\n')
        store = next(s for s in control['steps'] if s.get('id') == 'indsendelse')
        self.assertEqual(store['with']['name'], 'indsendelse-${{ needs.kandidat.outputs.sha }}-${{ github.run_attempt }}')
        # udgiv henter ikke zippen selv: prove-ci.sh laegger den verificerede zip i mappen, scriptet uploader fra.
        required = next(s for s in release['steps'] if 'prove-ci.sh' in s.get('run', ''))
        self.assertIn('"$RUNNER_TEMP/indsendelse"', required['run'])
        self.assertLess(release['steps'].index(required),
                        release['steps'].index(next(s for s in release['steps'] if s.get('id') == 'skript')))
        self.assertIn('"$ZIP_ID"', required['run'])
        self.assertIn('"$LIVE_ID"', required['run'])
        step_release = next(s for s in release['steps'] if s.get('id') == 'skript')
        self.assertEqual(step_release['env']['CWS_ZIP_SHA256'], '${{ needs.zip-kontrol.outputs.sha256 }}')
        # Execute the real checksum/ZIP selection with a local stand-in at the upload boundary.
        source = (ROOT / 'scripts/publish-cws.sh').read_text()
        start = source.index('if [[ -n "${CWS_ZIP:-}"')
        end = source.index('# Step 1:', start)
        self.assertIn('--data-binary @"$UPLOAD"', source)
        self.assertIn('UPLOAD="$ZIP"', source)
        body = 'set -euo pipefail\n' + source[start:end] + '\ncp "$ZIP" captured.zip\n'
        env.update(CWS_ZIP=str(zip_path), CWS_ZIP_SHA256=proof['sha256'])
        run(['bash', '-c', body], self.root, env)
        captured = self.root / 'captured.zip'
        self.assertEqual(zip_path.read_bytes(), captured.read_bytes())
        captured.unlink()
        zip_path.write_bytes(b'wrong')
        self.assertNotEqual(run(['bash', '-c', body], self.root, env, check=False).returncode, 0)
        self.assertFalse(captured.exists())

    def test_workflow_verifier_failure_reaches_job(self):
        workflow = ROOT / '.github/workflows/udgivelse.yml'
        step = run(['ruby', '-ryaml', '-e',
                    'puts YAML.load_file(ARGV[0])["jobs"]["zip-kontrol"]["steps"].find { |s| s["id"] == "zip" }["run"]',
                    workflow]).stdout
        runner = self.root / 'kontrol/scripts/kandidat-zip.py'
        runner.parent.mkdir(parents=True)
        runner.write_text('import sys\nif sys.argv[1] == "build":\n'
                          '    from pathlib import Path\n'
                          '    Path(sys.argv[sys.argv.index("--zip") + 1]).write_bytes(b"x")\n'
                          'else: sys.exit(7)\n')
        env = dict(os.environ, VERSION=VERSION, SOURCE_SHA=self.sha, RUNNER_TEMP=str(self.root),
                   GITHUB_OUTPUT=str(self.root / 'outputs'), GITHUB_RUN_ATTEMPT='2')
        result = run(['bash', '-c', step], self.root, env, check=False)
        self.assertEqual(result.returncode, 7)
        self.assertFalse((self.root / 'outputs').exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
