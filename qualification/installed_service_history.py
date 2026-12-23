"""Qualify the stock Linux OpenCode service using a disposable profile.

Run python3 qualification/installed_service_history.py after bun install.
Requires opencode and git on PATH. Seed two projects with the scripted
provider under standalone OpenCode. Stop both and start the default service
from each project in turn, using only the installed CLI to talk to it.
Check the full native inventory, retained records, tool timings and new
writes, including those in the other project before its plugin boots.
Pass --mixed to test service and standalone together, in both orders,
including live handover of the dashboard port when the owner exits.
"""
from __future__ import annotations

import argparse
import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack, closing, contextmanager
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

sys.dont_write_bytecode = True
from installed_cross_project_history import (
    isolated_environment, prepare, publish, request, require, server, verify, wait_dashboard,
)
from installed_host_smoke import NoRedirect, PrivateHost, endpoint_path, roster_response


class Service:
    proc = None  # Managed by OpenCode itself, not a child of this script.

    def __init__(self, binary, env, root, first):
        self.binary, self.env, self.root = binary, env, root
        self.label = f"{first} (service)"
        self.project = root / first / "project"
        self.opener = build_opener(ProxyHandler({}), NoRedirect())

    def cli(self, *args):
        result = subprocess.run([self.binary, *args], cwd=self.project, env=self.env, capture_output=True,
                                check=True, text=True, timeout=60)
        require(len(result.stdout) <= 8 * 1024 * 1024, "Service response exceeded read budget")
        return result.stdout

    def api(self, method, path, body=None):
        args = ("--data", json.dumps(body)) if body is not None else ()
        response = json.loads(self.cli("api", method, path, *args))
        return response.get("data", response)

    def activate(self, label):
        self.project = self.root / label / "project"
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            raw = self.cli("api", "GET", endpoint_path("/api/plugin", self.project))
            if any(p["id"] == "loom" and p.get("state", {}).get("status") == "active"
                   for p in roster_response(raw, self.project)):
                break
            time.sleep(.25)
        else:
            raise RuntimeError(f"Loom did not activate in project {label}")
        pid = self.api("GET", "/api/info")["pid"]
        args = (Path("/proc") / str(pid) / "cmdline").read_bytes().rstrip(b"\0").split(b"\0")
        require(args[1:] == [b"serve", b"--service"], "Expected the stock service launch")
        return pid


@contextmanager
def background(binary, env, root, label):
    owner = Service(binary, env, root, label)
    try:
        owner.pid = owner.activate(label)
        yield owner
    finally:
        owner.cli("service", "stop")


@contextmanager
def standalone(binary, env, root, label):
    with closing(PrivateHost(binary, root / label / "project", env, root, label)) as host:
        host.wait_roster("/api/plugin", "plugins", lambda plugins: any(
            p["id"] == "loom" and p.get("state", {}).get("status") == "active" for p in plugins))
        yield host


def mixed_launches(binary, env, root, origin, expected):
    native = {"A": Service.api, "B": request}
    for first, second in ("AB", "BA"):
        hosts = {"A": background(binary, env, root, "A"), "B": standalone(binary, env, root, "B")}
        with ExitStack() as primary:
            owner = primary.enter_context(hosts[first])
            wait_dashboard(owner, origin)
            with hosts[second] as peer:
                pair = {first: owner, second: peer}
                require(pair["A"].pid != pair["B"].proc.pid, "Expected two independent OpenCode hosts")
                for label, host in pair.items():
                    title = f"Mixed {first} first, new session in {label}"
                    result = native[label](host, "POST", "/api/session", {
                        "title": title, "location": {"directory": str(host.project)}})
                    expected[title] = (result["id"], None)
                verify(owner, origin, expected, f"Mixed {first} with {second} live", native[first])
                primary.close()
                wait_dashboard(peer, origin)
                verify(peer, origin, expected, f"Mixed {second} after {first} exited", native[second])


def run(root, mixed=False):
    binary = shutil.which("opencode")
    require(binary, "Put the installed OpenCode executable on PATH")
    env = isolated_environment(root)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    candidate = prepare(root, env, port)
    expected = {}
    for label in "AB":
        with server(binary, root, env, label) as host:
            publish(host, expected, mixed and label == "B")
            print(f"Seeded project {label}, now {len(expected)} sessions", flush=True)
    # Only Loom in the service. The standalone scripted provider is project-specific.
    config = {"plugins": ["*", {"package": str(candidate), "options": {"dashboardPort": port}}],
              "update": "disable", "share": "disabled", "automations": False}
    (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
    if mixed:
        return mixed_launches(binary, env, root, origin, expected)
    previous = None
    for first, second in ("AB", "BA"):
        with background(binary, env, root, first) as owner:
            require(owner.pid != previous, "Service did not restart between project orders")
            previous = owner.pid
            wait_dashboard(owner, origin)
            verify(owner, origin, expected, f"Service {first} before {second}", Service.api)
            for label in (first, second):
                if label == second:
                    require(owner.activate(label) == owner.pid, "Expected one service shared by both projects")
                title = f"Service {first} from {label}"
                result = owner.api("POST", "/api/session", {"title": title, "location": {"directory": str(owner.project)}})
                expected[title] = (result["id"], None)
            verify(owner, origin, expected, f"Service {first} with {second} active", Service.api)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mixed", action="store_true", help="Test mixed service and standalone handover")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="loom-installed-service-") as directory:
        run(Path(directory).resolve(), options.mixed)
