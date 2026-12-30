"""Exercise the local runner with synthetic processes, never installed clients."""
import importlib.util
import os
from pathlib import Path
import signal
import select
import subprocess
import sys
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('runner', ROOT / 'scripts/klienter-lokalt/runner.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class RunnerTests(unittest.TestCase):
    def setUp(self):
        left, right = ROOT / 'extension', ROOT / 'mcp-server/extension'
        files = lambda root: sorted(p.relative_to(root) for p in root.rglob('*') if p.is_file())
        self.assertEqual(files(left), files(right))
        for path in files(left):
            self.assertEqual((left / path).read_bytes(), (right / path).read_bytes(), str(path))

    def run_child(self, source):
        return runner.run_process([sys.executable, '-I', '-B', '-c', source], str(ROOT), 8)

    def test_118_stderr_is_not_model_evidence(self):
        code, error, output = self.run_child("import sys; print('answer'); print('browsermcp.dev pairing-needed', file=sys.stderr)")
        self.assertEqual((code, error, output), (0, None, 'answer\n'))

    def test_118_both_streams_share_the_existing_output_limit(self):
        for stream in ['sys.stdout', 'sys.stderr']:
            with self.subTest(stream=stream):
                code, error, output = self.run_child(f"import sys; {stream}.write('x' * {runner.OUTPUT_LIMIT + 1})")
                self.assertEqual((code, error, output), (None, 'output-limit', ''))
        code, error, output = self.run_child("import sys; sys.stdout.write('x' * 70000); sys.stderr.write('y' * 70000)")
        self.assertEqual((code, error, output), (None, 'output-limit', ''))

    def test_147_cleanup_terminates_only_the_owned_process_group(self):
        with tempfile.TemporaryDirectory() as temporary:
            source = "import subprocess,sys,time; p=subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)']); print(p.pid,flush=True); time.sleep(60)"
            child = subprocess.Popen([sys.executable, '-c', source], stdout=subprocess.PIPE,
                                     start_new_session=True)
            descendant = int(child.stdout.readline())
            try:
                self.assertEqual(os.getpgid(child.pid), child.pid)
                self.assertEqual(os.getpgid(descendant), child.pid)
                self.assertNotEqual(os.getpgrp(), child.pid)
                runner.stop_process(child)
                self.assertEqual(child.returncode, -signal.SIGKILL)
                # pidfd becomes readable when the owned descendant exits, even before init reaps it.
                # macOS has no pidfd; there launchd reaps it at once, so its PID disappears instead.
                fd = None
                try:
                    if hasattr(os, 'pidfd_open'):
                        fd = os.pidfd_open(descendant)
                    else:
                        deadline = time.monotonic() + 8
                        while time.monotonic() < deadline:
                            os.kill(descendant, 0)
                            time.sleep(0.05)
                        self.fail('owned descendant survived cleanup')
                except ProcessLookupError:
                    pass
                if fd is not None:
                    try:
                        self.assertTrue(select.select([fd], [], [], 8)[0], 'owned descendant survived cleanup')
                    finally:
                        os.close(fd)
                self.assertTrue(child.stdout.closed)
            finally:
                runner.stop_process(child)

    def test_147_already_exited_process_is_cleaned_without_exception(self):
        child = subprocess.Popen([sys.executable, '-c', 'pass'], stdout=subprocess.PIPE,
                                 start_new_session=True)
        child.wait()
        runner.stop_process(child)
        self.assertTrue(child.stdout.closed)

    def test_147_ended_but_not_reaped_process_is_cleaned_without_exception(self):
        child = subprocess.Popen([sys.executable, '-c', 'pass'], stdout=subprocess.PIPE,
                                 start_new_session=True)
        # Nothing here waits for the child, so it stays ended and unreaped (Z) when the signal is sent.
        deadline = time.monotonic() + 20
        while 'Z' not in subprocess.run(['ps', '-o', 'stat=', '-p', str(child.pid)], capture_output=True, text=True).stdout:
            self.assertLess(time.monotonic(), deadline, 'the child never ended')
        self.assertIsNone(child.returncode)
        with patch.object(runner.os, 'killpg', wraps=os.killpg) as kill:
            runner.stop_process(child)
        sent = [call.args[1] for call in kill.call_args_list if call.args[1] != 0]
        self.assertEqual(sent, [signal.SIGKILL], 'no stop signal is sent once the child has been reaped')
        self.assertEqual(child.returncode, 0)

    def test_147_a_refusal_that_stays_is_raised(self):
        child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)'], stdout=subprocess.PIPE,
                                 start_new_session=True)
        try:
            with patch.object(runner.os, 'killpg', side_effect=PermissionError(1, 'refused')):
                with self.assertRaises(PermissionError):
                    runner.stop_process(child, seconds=0.2)
        finally:
            runner.stop_process(child)
        self.assertEqual(child.returncode, -signal.SIGKILL)

    def test_147_something_left_in_the_group_that_we_may_not_stop_is_raised(self):
        child = subprocess.Popen([sys.executable, '-c', 'pass'], stdout=subprocess.PIPE,
                                 start_new_session=True)
        child.wait()
        with patch.object(runner.os, 'killpg', side_effect=PermissionError(1, 'refused')) as kill:
            with self.assertRaises(PermissionError):
                runner.stop_process(child, seconds=0.2)
        self.assertEqual([call.args[1] for call in kill.call_args_list if call.args[1] != 0], [signal.SIGKILL])
        runner.stop_process(child)
        self.assertTrue(child.stdout.closed)

    def test_147_closed_child_stdin_cannot_override_the_recorded_outcome(self):
        child = subprocess.Popen([sys.executable, '-c', 'pass'], stdin=subprocess.PIPE,
                                 stdout=subprocess.PIPE, start_new_session=True)
        child.wait()
        # A failed ACP flush can leave bytes buffered after the child has exited.
        child.stdin.write(b'pending ACP request')
        runner.stop_process(child)
        self.assertTrue(child.stdin.closed)
        self.assertTrue(child.stdout.closed)

    def test_286_marker_is_a_whole_token_and_never_a_success_verdict(self):
        args = SimpleNamespace(client='claude', scenario='pairing-needed', timeout=8)
        for text, expected in [('pairing-needed', True), ('Error: pairing-needed.', True),
                               ('not-pairing-needed', False), ('pairing-needed-extra', False),
                               ('xpairing-needed', False), ('PAIRING-NEEDED', True)]:
            with self.subTest(text=text):
                result = {'signals': {}}
                replies = [(0, None, '2.1.263 (Claude Code)'), (0, None, '-p, --print'), (0, None, text)]
                with patch.object(runner, 'executable_for', return_value='/synthetic/client'), \
                     patch.object(runner, 'run_process', side_effect=replies):
                    outcome = runner.check_and_run(args, result, str(ROOT))
                self.assertEqual(result['signals']['pairing_needed_mentioned'], expected)
                self.assertEqual(outcome, ('not-yet', 'needs-reviewed-e5-evidence'))


if __name__ == '__main__':
    unittest.main(verbosity=2)
