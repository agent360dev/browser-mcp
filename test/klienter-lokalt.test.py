"""Synthetic fixtures. No client from the caller's PATH can be launched."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(os.environ.get("BMCP_TEST_TREE", Path(__file__).resolve().parents[1]))
RUNNER = ROOT / "scripts/klienter-lokalt.sh"
SHA = "1" * 40
PREREQS = ["--existing-connection", "--candidate-sha", SHA,
           "--server-version", "1.36.0", "--extension-version", "1.36.1"]
EXPECTED = {
    "claude": ["-p"], "codex": ["exec", "--skip-git-repo-check"],
    "gemini": ["-p"], "qwen": ["-p"], "copilot": ["-p"],
    "cline": ["--acp"], "opencode": ["run"], "goose": ["run", "--text"],
    "agent": ["-p"],
}
FAKE = r'''
import json
import os
from pathlib import Path
import re
import sys
import time
from urllib.request import urlopen

name = Path(sys.argv[0]).name
args = sys.argv[1:]
mode = os.environ.get("FIXTURE_MODE")

def record(**data):
    with open(os.environ["FIXTURE_TRACE"], "a") as out:
        print(json.dumps({"name": name, "cwd": os.getcwd(), **data}), file=out)

record(argv=args, connection=os.environ.get("EXISTING_CONNECTION_FIXTURE") == "private-canary")
if args == ["--version"]:
    if mode == "version-extra-text":
        print("2.1.259 (Claude Code) private-canary")
    elif name == "claude" or mode == "claude-version":
        print("2.1.259 (Claude Code)")
    else:
        print(f"{name} 42.8.9")
elif args[-1:] == ["--help"]:
    help_lines = {
        "claude": "  -p, --print    Print response and exit",
        "codex": "  --skip-git-repo-check   Run outside a repository",
        "gemini": "  -p, --prompt    Prompt",
        "qwen": "  -p, --prompt    Prompt",
        "copilot": "  -p, --prompt <text>  Execute a prompt directly",
        "opencode": "opencode run [message..]",
        "goose": "  --text <TEXT>  Input text",
        "agent": "  -p, --print  Print response",
    }
    print("usage unknown" if mode == "unsupported" else help_lines[name])
elif args == ["--acp"]:
    for line in sys.stdin:
        request = json.loads(line)
        record(method=request.get("method"), params=request.get("params"))
        method = request.get("method")
        if method == "initialize":
            if mode == "unsupported":
                print("legacy Cline", flush=True)
                break
            result = {"protocolVersion": 1}
        elif method == "session/new":
            if mode == "disconnected":
                print(json.dumps({"id": request["id"], "error": {"code": 1, "message": "private-canary"}}), flush=True)
                break
            result = {"sessionId": "fixture"}
        elif method == "session/prompt":
            print(json.dumps({"method": "session/update", "params": {"update": {
                "sessionUpdate": "agent_message_chunk", "content": {
                    "type": "text", "text": "browsermcp.dev and private-canary"
                }
            }}}), flush=True)
            result = {"stopReason": "end_turn"}
        else:
            raise SystemExit(90)
        print(json.dumps({"id": request["id"], "result": result}), flush=True)
elif mode == "nonzero":
    print("private-canary", file=sys.stderr)
    raise SystemExit(7)
elif mode == "timeout":
    time.sleep(20)
elif mode == "output-limit":
    print("private-canary" * 16000, flush=True)
elif mode == "2fa":
    url, = re.findall(r"http://127\.0\.0\.1:[0-9]+/", args[-1])
    assert "246810" not in args[-1]
    with urlopen(url, data=b"code=246810", timeout=1) as response:
        assert b"Accepted" in response.read()
else:
    print("browsermcp.dev pairing-needed private-canary")
'''


class ClientFixture(unittest.TestCase):
    def setUp(self):
        checkout = Path(__file__).resolve().parents[1]
        left, right = checkout / "extension", checkout / "mcp-server/extension"
        files = lambda root: sorted(p.relative_to(root) for p in root.rglob('*') if p.is_file())
        self.assertEqual(files(left), files(right))
        for path in files(left):
            self.assertEqual((left / path).read_bytes(), (right / path).read_bytes(), str(path))
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.trace = self.directory / "trace"
        bin_dir = self.directory / "bin"
        home = self.directory / "private-home"
        bin_dir.mkdir()
        home.mkdir()
        self.runner_tmp = self.directory / "runner-tmp"
        self.runner_tmp.mkdir()
        (home / ".sensitive-fixture").write_text("private-canary")
        (bin_dir / "python3").symlink_to(sys.executable)
        (bin_dir / "dirname").symlink_to(shutil.which("dirname"))
        for executable in EXPECTED:
            path = bin_dir / executable
            path.write_text("#!" + sys.executable + "\n" + FAKE)
            path.chmod(0o700)
        self.env = {
            "PATH": str(bin_dir), "HOME": str(home), "FIXTURE_TRACE": str(self.trace),
            "EXISTING_CONNECTION_FIXTURE": "private-canary", "TMPDIR": str(self.runner_tmp),
        }
        self.bin_dir = bin_dir

    def invoke(self, *args, mode="", expected_exit=0):
        proc = subprocess.run(
            [str(RUNNER), *args], env={**self.env, "FIXTURE_MODE": mode},
            capture_output=True, text=True, timeout=5,
        )
        self.assertNotIn("private-canary", proc.stdout + proc.stderr)
        self.assertNotIn(self.env["HOME"], proc.stdout + proc.stderr)
        self.assertEqual(proc.returncode, expected_exit, proc.stderr)
        rows = [json.loads(line) for line in self.trace.read_text().splitlines()] if self.trace.exists() else []
        self.trace.unlink(missing_ok=True)
        for cwd in {row["cwd"] for row in rows}:
            work_dir = Path(cwd).resolve()
            self.assertEqual(work_dir.parent, self.runner_tmp.resolve())
            self.assertFalse(work_dir.exists())
        self.assertEqual(list(self.runner_tmp.iterdir()), [])
        return json.loads(proc.stdout), rows, proc.stderr


class FixtureTests(ClientFixture):
    def test_selected_client_argv_and_no_e5_pass(self):
        for executable, model_args in EXPECTED.items():
            client = "cursor" if executable == "agent" else executable
            with self.subTest(client=client):
                payload, trace, _ = self.invoke(client, "--run", *PREREQS)
                self.assertEqual({row["name"] for row in trace}, {executable})
                self.assertTrue(trace[0]["connection"])
                self.assertEqual(trace[0]["argv"], ["--version"])
                self.assertEqual(payload["client_version"], "2.1.259" if client == "claude" else "42.8.9")
                self.assertEqual(payload["candidate_sha"], SHA)
                self.assertEqual(payload["server_version"], "1.36.0")
                self.assertEqual(payload["extension_version"], "1.36.1")
                self.assertTrue(payload["os"] and payload["run_at"])
                self.assertEqual(payload["e5"], "unmeasured")
                self.assertEqual(payload["last_run"], "Last run: not yet")
                self.assertEqual(payload["reason"], "needs-reviewed-e5-evidence")
                self.assertEqual(len({row["cwd"] for row in trace}), 1)
                if client == "cline":
                    self.assertEqual(trace[1]["argv"], model_args)
                    self.assertEqual([row["method"] for row in trace[2:]],
                                     ["initialize", "session/new", "session/prompt"])
                    self.assertEqual(trace[3]["params"]["mcpServers"], [])
                    model_prompt = trace[4]["params"]["prompt"][0]["text"]
                else:
                    self.assertEqual(len(trace), 3)
                    if client == "claude":
                        self.assertEqual(trace[1]["argv"], ["--help"])
                    self.assertEqual(trace[2]["argv"][:-1], model_args)
                    model_prompt = trace[2]["argv"][-1]
                self.assertIn("Open example.com and take a screenshot", model_prompt)

    def test_claude_version_suffix_is_exact_and_client_specific(self):
        for client, mode in [("claude", "version-extra-text"), ("codex", "claude-version")]:
            with self.subTest(client=client, mode=mode):
                info, trace, _ = self.invoke(client, "--run", *PREREQS, mode=mode)
                self.assertEqual(info["reason"], "client-version-unavailable")
                self.assertIsNone(info["client_version"])
                self.assertEqual([row["argv"] for row in trace], [["--version"]])

    def test_preconditions_missing_client_and_no_fallback(self):
        for args, reason in [
            (["claude"], "explicit-run-required"),
            (["claude", "--run"], "existing-connection-unconfirmed"),
            (["claude", "--run", "--existing-connection"], "candidate-metadata-incomplete"),
        ]:
            info, trace, _ = self.invoke(*args)
            self.assertEqual(info["reason"], reason)
            self.assertEqual(trace, [])
        (self.bin_dir / "agent").unlink()
        info, trace, _ = self.invoke("cursor", "--run", *PREREQS)
        self.assertEqual(info["reason"], "client-not-installed")
        self.assertIn("GUI", info["next"])
        self.assertEqual(trace, [])

    def test_unknown_interface_disconnection_and_selection(self):
        info, trace, _ = self.invoke("cursor", "--run", *PREREQS, mode="unsupported")
        self.assertEqual(info["reason"], "headless-interface-unverified")
        self.assertEqual([row["argv"] for row in trace], [["--version"], ["--help"]])
        info, trace, _ = self.invoke("cline", "--run", *PREREQS, mode="disconnected")
        self.assertEqual(info["reason"], "connection-unavailable")
        self.assertEqual([row["method"] for row in trace[2:]], ["initialize", "session/new"])
        proc = subprocess.run(
            [str(RUNNER), "claude", "codex", "--run", *PREREQS], env=self.env,
            capture_output=True, timeout=5,
        )
        self.assertEqual(proc.returncode, 2)
        self.assertFalse(self.trace.exists())

    def test_model_errors_are_bounded_and_not_a_last_run(self):
        for mode, reason in [("nonzero", "model-nonzero"), ("timeout", "timeout"),
                             ("output-limit", "output-limit")]:
            with self.subTest(mode=mode):
                info, trace, _ = self.invoke("claude", "--run", *PREREQS, "--timeout", "0.5",
                                             mode=mode, expected_exit=1)
                self.assertEqual(info["status"], "failed")
                self.assertEqual(info["reason"], reason)
                self.assertEqual(info["last_run"], "Last run: not yet")
                self.assertEqual(len(trace), 3)
                self.assertEqual(info["exit_code"], 7 if mode == "nonzero" else None)

    def test_docs_and_pairing_scene_signals(self):
        for scene, signal in [("docs", "docs_host_mentioned"),
                              ("pairing-needed", "pairing_needed_mentioned")]:
            with self.subTest(scene=scene):
                info, _, _ = self.invoke("claude", "--run", *PREREQS, "--scene", scene)
                self.assertEqual(info["signals"], {signal: True})
                self.assertEqual(info["status"], "not-yet")


class HTTPIntegrationTests(ClientFixture):
    def test_2fa_loopback_http_form(self):
        info, _, stderr = self.invoke("claude", "--run", *PREREQS, "--scene", "2fa", mode="2fa")
        self.assertEqual(info["signals"], {"synthetic_form_accepted": True})
        self.assertEqual(info["status"], "not-yet")
        self.assertIn("246810", stderr)


def prove_mutations():
    mutations = (
        ("hardcoded /tmp", 'TemporaryDirectory(prefix="bmcp-e5-")',
         'TemporaryDirectory(prefix="bmcp-e5-", dir="/tmp")',
         "test_selected_client_argv_and_no_e5_pass"),
        ("Claude version suffix", 'if client == "claude":', 'if False:',
         "test_selected_client_argv_and_no_e5_pass"),
        ('argv', '(), ("-p",), r"-p', '(), ("--wrong",), r"-p',
         "test_selected_client_argv_and_no_e5_pass"),
        ('false E5', '"Last run: not yet"', '"Last run: passed"', "test_selected_client_argv_and_no_e5_pass"),
        ('unconfirmed connection', 'elif not args.existing_connection:', 'elif False:',
         "test_preconditions_missing_client_and_no_fallback"),
    )
    relative = Path("scripts/klienter-lokalt/runner.py")
    source = (ROOT / relative).read_text()
    for name, old, new, test in mutations:
        if old not in source:
            raise AssertionError("mutation anchor missing: " + name)
        with tempfile.TemporaryDirectory() as temporary:
            mutated = Path(temporary)
            (mutated / relative).parent.mkdir(parents=True)
            shutil.copy2(RUNNER, mutated / RUNNER.relative_to(ROOT))
            (mutated / relative).write_text(source.replace(old, new, 1))
            proof = subprocess.run(
                [sys.executable, "-I", "-B", __file__, "FixtureTests." + test],
                env={**os.environ, "BMCP_TEST_TREE": temporary}, capture_output=True, text=True,
                timeout=12,
            )
            if proof.returncode != 1 or "AssertionError" not in proof.stderr:
                raise AssertionError("expected assertion failure for " + name + "\n" + proof.stderr)
            print("Detected mutation:", name)


if __name__ == "__main__":
    if sys.argv[1:] == ["--mutations"]:
        prove_mutations()
    else:
        unittest.main(verbosity=2)
