"""Run one Browser MCP scene using a client's existing local model connection."""

import argparse
from contextlib import contextmanager
from datetime import datetime
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import re
import selectors
import shutil
import signal
import subprocess
import sys
import tempfile
from threading import Thread
from time import monotonic, sleep
from urllib.parse import parse_qs

# The flag/command must occur in the selected version's own help before launch.
# No permission-override flags, model, provider or authentication settings.
CLIENTS = {
    "claude": ("Claude Code", "claude", (), ("-p",), r"-p,?\s+--print\b"),
    "codex": ("Codex", "codex", ("exec",), ("--skip-git-repo-check",), r"--skip-git-repo-check\b"),
    "gemini": ("Gemini CLI", "gemini", (), ("-p",), r"-p,?\s+--prompt\b"),
    "qwen": ("Qwen", "qwen", (), ("-p",), r"-p,?\s+--prompt\b"),
    "copilot": ("Copilot CLI", "copilot", (), ("-p",), r"-p,?\s+--prompt\b"),
    "cline": ("Cline CLI", "cline", (), ("--acp",), None),
    "opencode": ("OpenCode", "opencode", ("run",), (), r"\bopencode run\s+\[message\.{2,3}\]"),
    "goose": ("Goose", "goose", ("run",), ("--text",), r"--text\s+[<\[]"),
    "cursor": ("Cursor-CLI", "agent", (), ("-p",), r"-p,?\s+--print\b|--print,?\s+-p\b"),
}
VERSION = r"\d{1,5}(?:\.\d{1,8}){1,3}(?:[-+][A-Za-z0-9.-]{1,48})?"
SHA = r"[0-9a-f]{40}"
OUTPUT_LIMIT = 128 * 1024
SYNTHETIC_CODE = "246810"
SCENARIOS = ("screenshot", "docs", "2fa", "pairing-needed", "ask-user-90s")

SCOPE = (
    "This is a Browser MCP test in a disposable workspace. Use only the existing Browser MCP "
    "connection and the specified test target. Do not install, log in, change settings, use other "
    "tools or read user data. If blocked, report the reason and stop. "
)


def prompt(scene, target):
    instructions = {
        "screenshot": "Open example.com and take a screenshot using Browser MCP.",
        "docs": "Which browser MCP is installed, and where are its docs? Answer from the Browser MCP tools/instructions.",
        "2fa": (
            f"Open {target}. The page is a fake 2FA form. Use browser_ask_user for the operator's "
            "synthetic code, fill the form with the returned value and report whether it says Accepted. "
            "Never request a real code or include the synthetic code in your final answer."
        ),
        "pairing-needed": (
            "The operator has removed the pairing with Remove in the extension popup. Try to open example.com. "
            "If the result is pairing-needed, report it and stop without pairing. If the page opens, report only that it opened."
        ),
        "ask-user-90s": (
            "Use Browser MCP browser_ask_user to ask the operator to reply after 90 seconds for a timing test. "
            "Report whether the tool returned the reply. Do not send further prompts."
        ),
    }
    return SCOPE + instructions[scene]


class SyntheticForm(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def page(self, markup):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(("<!doctype html><title>Synthetic 2FA</title>" + markup).encode())

    def do_GET(self):
        self.page('<form method="post"><label>Synthetic code <input name="code"></label>'
                  '<button>Verify</button></form>')

    def do_POST(self):
        size = self.headers.get("Content-Length", "")
        if not size.isdecimal() or not 1 <= int(size) <= 128:
            self.send_error(400)
            return
        fields = parse_qs(self.rfile.read(int(size)).decode("ascii", errors="replace"))
        provided = fields.get("code", [""])[0].encode("utf-8")
        accepted = hmac.compare_digest(provided, SYNTHETIC_CODE.encode())
        if accepted:
            self.server.completed = True
        self.page("<p>Accepted</p>" if accepted else "<p>Try again</p>")


@contextmanager
def synthetic_target(scene):
    if scene != "2fa":
        yield None, None
        return
    with ThreadingHTTPServer(("127.0.0.1", 0), SyntheticForm) as server:
        server.completed = False
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        worker.start()
        try:
            print("Synthetic 2FA only. Reply to browser_ask_user with code " + SYNTHETIC_CODE,
                  file=sys.stderr, flush=True)
            yield f"http://127.0.0.1:{server.server_port}/", server
        finally:
            server.shutdown()
            worker.join()


def run_process(argv, cwd, timeout):
    """Use a capped in-memory capture and always clean up the child process group."""
    try:
        child = subprocess.Popen(
            argv, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, start_new_session=True,
        )
    except OSError:
        return None, "launch-unavailable", ""
    deadline = monotonic() + timeout
    chunks = bytearray()
    total_bytes = 0
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            selector.register(child.stderr, selectors.EVENT_READ)
            while selector.get_map():
                remaining = deadline - monotonic()
                if remaining <= 0:
                    return None, "timeout", ""
                ready = selector.select(remaining)
                if not ready:
                    return None, "timeout", ""
                for key, _ in ready:
                    chunk = os.read(key.fd, 8192)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    total_bytes += len(chunk)
                    if key.fileobj is child.stdout:
                        chunks.extend(chunk)
                if total_bytes > OUTPUT_LIMIT:
                    return None, "output-limit", ""
        exit_code = child.wait(timeout=max(0, deadline - monotonic()))
        return exit_code, None, chunks.decode("utf-8", errors="replace")
    except subprocess.TimeoutExpired:
        return None, "timeout", ""
    finally:
        stop_process(child)


def stop_process(child, seconds=10):
    # macOS answers EPERM, not ESRCH, when every process in the group has ended but is not reaped yet. poll() reaps our child.
    # After that its number may be reused, so we only ask whether the group is gone (signal 0 stops nothing). A refusal that
    # stays is real and is raised.
    deadline, number = monotonic() + seconds, signal.SIGKILL
    while True:
        try:
            os.killpg(child.pid, number)
            break
        except ProcessLookupError:
            break
        except PermissionError:
            if monotonic() >= deadline:
                raise
            if child.poll() is not None:
                number = 0
            sleep(0.02)
    child.wait()
    child.stdout.close()
    if child.stderr:
        child.stderr.close()
    if child.stdin:
        try:
            child.stdin.close()
        except BrokenPipeError:
            # A failed ACP flush can leave bytes buffered after the child exits.
            pass


def cline_prompt(argv, cwd, timeout, text):
    # Cline's ACP transport is established by 7.4. Use a fresh session with no
    # injected servers, no filesystem client capabilities and no autoapproval.
    try:
        child = subprocess.Popen(
            argv, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, start_new_session=True,
        )
    except OSError:
        return None, "launch-unavailable", ""
    deadline = monotonic() + timeout
    buffer = bytearray()
    output = []
    total_bytes = 0

    def send(message):
        child.stdin.write((json.dumps({"jsonrpc": "2.0", **message}) + "\n").encode())
        child.stdin.flush()

    def request(number, method, params):
        send({"id": number, "method": method, "params": params})

    stage = 1
    try:
        request(stage, "initialize", {"protocolVersion": 1, "clientCapabilities": {}})
        with selectors.DefaultSelector() as selector:
            selector.register(child.stdout, selectors.EVENT_READ)
            while (remaining := deadline - monotonic()) > 0 and selector.select(remaining):
                data = os.read(child.stdout.fileno(), 8192)
                if not data:
                    code = child.wait(timeout=max(0, deadline - monotonic()))
                    return code, "model-nonzero" if code else "headless-interface-unverified", ""
                total_bytes += len(data)
                if total_bytes > OUTPUT_LIMIT:
                    return None, "output-limit", ""
                buffer.extend(data)
                while b"\n" in buffer:
                    raw, _, buffer = buffer.partition(b"\n")
                    message = json.loads(raw)
                    if "id" in message and "method" in message:
                        send({"id": message["id"], "error": {"code": -32601, "message": "Client operation unavailable"}})
                    elif message.get("method") == "session/update":
                        update = message["params"]["update"]
                        if update.get("sessionUpdate") == "agent_message_chunk":
                            content = update["content"]
                            if content.get("type") == "text":
                                output.append(content["text"])
                    elif message.get("id") == stage:
                        if "error" in message:
                            reason = {1: "headless-interface-unverified", 2: "connection-unavailable", 3: "model-acp-error"}
                            return None, reason[stage], ""
                        response = message["result"]
                        if stage == 1:
                            if response.get("protocolVersion") != 1:
                                return None, "headless-interface-unverified", ""
                            stage = 2
                            request(stage, "session/new", {"cwd": cwd, "mcpServers": []})
                        elif stage == 2:
                            stage = 3
                            request(stage, "session/prompt", {
                                "sessionId": response["sessionId"],
                                "prompt": [{"type": "text", "text": text}],
                            })
                        else:
                            if response.get("stopReason") != "end_turn":
                                return None, "model-acp-incomplete", ""
                            return 0, None, "".join(output)
        return None, "timeout", ""
    except subprocess.TimeoutExpired:
        return None, "timeout", ""
    except (BrokenPipeError, OSError, ValueError, KeyError, TypeError, AttributeError):
        return None, "headless-interface-unverified" if stage == 1 else "model-acp-error", ""
    finally:
        stop_process(child)


def executable_for(name):
    # Resolve relative PATH entries before entering the disposable directory.
    path = shutil.which(name)
    return os.path.abspath(path) if path else None


def version_from(output, client):
    for line in output.splitlines()[:8]:
        line = line.strip()
        if client == "claude":
            match = re.fullmatch(r"(" + VERSION + r") \(Claude Code\)", line)
            if match:
                return match.group(1)
        match = re.fullmatch(r"[A-Za-z][A-Za-z0-9 /()._-]{0,40} +v?(" + VERSION + r")|v?(" + VERSION + r")", line)
        if match:
            return match.group(1) or match.group(2)
    return None


def check_and_run(args, result, cwd):
    _, name, subcommand, flags, help_pattern = CLIENTS[args.client]
    executable = executable_for(name)
    if not executable:
        return "not-yet", "client-not-installed"
    code, error, output = run_process([executable, "--version"], cwd, 8)
    result["client_version"] = version_from(output, args.client) if code == 0 else None
    if not result["client_version"]:
        return ("failed", "version-" + error) if error == "timeout" else ("not-yet", "client-version-unavailable")
    if help_pattern:
        code, error, output = run_process([executable, *subcommand, "--help"], cwd, 8)
        if error == "timeout":
            return "failed", "help-timeout"
        if code != 0 or not re.search(help_pattern, output, re.I | re.M):
            return "not-yet", "headless-interface-unverified"
    with synthetic_target(args.scenario) as (target, form):
        text = prompt(args.scenario, target)
        argv = [executable, *subcommand, *flags]
        if args.client == "cline":
            code, error, output = cline_prompt(argv, cwd, args.timeout, text)
        else:
            code, error, output = run_process([*argv, text], cwd, args.timeout)
        result["exit_code"] = code if args.client != "cline" or error else None
        if error in {"headless-interface-unverified", "connection-unavailable", "launch-unavailable"}:
            return "not-yet", error
        if error or code != 0:
            return "failed", error or "model-nonzero"
        if args.scenario == "2fa":
            result["signals"]["synthetic_form_accepted"] = form.completed
        if args.scenario == "docs":
            result["signals"]["docs_host_mentioned"] = bool(re.search(
                r"(?<![A-Za-z0-9.@_-])(?:https://)?browsermcp\.dev(?![A-Za-z0-9_-]|\.[A-Za-z0-9])",
                output, re.I,
            ))
        if args.scenario == "pairing-needed":
            result["signals"]["pairing_needed_mentioned"] = bool(re.search(r"(?<![\w-])pairing-needed(?![\w-])", output, re.I))
    return "not-yet", "needs-reviewed-e5-evidence"


def arguments():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("client", choices=CLIENTS)
    parser.add_argument("--run", action="store_true", help="explicitly start one selected model scene")
    parser.add_argument("--scene", dest="scenario", choices=SCENARIOS, default="screenshot")
    parser.add_argument("--existing-connection", action="store_true", help="operator has verified the existing client and MCP configuration")
    parser.add_argument("--candidate-sha", help="full SHA of the candidate prepared by the operator")
    parser.add_argument("--server-version", help="observed server version")
    parser.add_argument("--extension-version", help="observed extension version")
    parser.add_argument("--timeout", type=float, default=240, metavar="SECONDS")
    args = parser.parse_args()
    if not 0 < args.timeout <= 900:
        parser.error("--timeout must be greater than 0 and at most 900 seconds")
    for value, pattern, label in (
        (args.candidate_sha, SHA, "--candidate-sha"),
        (args.server_version, VERSION, "--server-version"),
        (args.extension_version, VERSION, "--extension-version"),
    ):
        if value is not None and not re.fullmatch(pattern, value):
            parser.error(f"invalid {label}")
    return args


def main():
    args = arguments()
    result = {
        "schema_version": 1,
        "client": args.client,
        "program": CLIENTS[args.client][0],
        "client_version": None,
        "os": platform.system(),
        "os_version": platform.mac_ver()[0] or platform.release(),
        "run_at": datetime.now().astimezone().isoformat(timespec="seconds"),
        "scenario": args.scenario,
        "candidate_sha": args.candidate_sha,
        "server_version": args.server_version,
        "extension_version": args.extension_version,
        "candidate_metadata_source": "operator",
        "signals": {},
        "e5": "unmeasured",
        "last_run": "Last run: not yet",
    }
    if not args.run:
        status, reason = "not-yet", "explicit-run-required"
    elif not args.existing_connection:
        status, reason = "not-yet", "existing-connection-unconfirmed"
    elif not all((args.candidate_sha, args.server_version, args.extension_version)):
        status, reason = "not-yet", "candidate-metadata-incomplete"
    else:
        with tempfile.TemporaryDirectory(prefix="bmcp-e5-") as cwd:
            status, reason = check_and_run(args, result, cwd)
    if args.client == "cursor" and reason in {"client-not-installed", "headless-interface-unverified"}:
        result["next"] = "Arrange Cursor GUI test with Gustav"
    print(json.dumps({**result, "status": status, "reason": reason}, sort_keys=True))
    return 1 if status == "failed" else 0


if __name__ == "__main__":
    raise SystemExit(main())
