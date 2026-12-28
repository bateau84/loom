"""Two installed OpenCode processes, independent projects, one real Linux pool."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import secrets
import subprocess
import tempfile
import threading
import time

from installed_host_smoke import require
from installed_questions import call, events, idle, request, target_requests
from resource_launch import provider, TESTS
from resource_probe import probe


def resource(s, session, op, **args):
    return s.command(session, call("resource", dict(operation=op, **args)), "resource")


def competing_host(pool, fixture, granted):
    with probe("manager", TESTS / "resource-manager", fixture=fixture, pool=pool) as (s, root):
        session = s.session("asker")
        require(resource(s, session, "reserve", capacity="auto", wait=False)["state"] == "busy",
                "Second host took occupied capacity")
        before = len(target_requests(root, session))
        result = resource(s, session, "reserve", capacity="auto", wait_timeout="20s")
        require(result["cpu"] == 1 and result["memoryMiB"] == 256, "Project and local defaults missing")
        require(result["state"] == "granted" and granted.is_set(), "Granted too early or timed out")
        require(len(target_requests(root, session)) == before + 2, "Extra model calls while queued")
        require(resource(s, session, "release")["state"] == "released", "Second release failed")


def timed_run(s, session, root):
    project = root / "project"
    for name in (".starts", ".release", ".group-missing"):
        (project / name).unlink()
    result = resource(s, session, "reserve", capacity="auto", duration="4s")
    require(result["state"] == "granted", "Timed grant missing")
    job = secrets.token_hex(8)
    s.jobs[job] = {"compatibilityShell": True}
    (root / "jobs.json").write_text(json.dumps(s.jobs))
    request(s.host, "POST", f"/api/session/{session}/prompt", {"text": "LOOM_HARNESS_JOB:" + job})
    for _ in range(60):
        if (project / ".starts").exists():
            break
        time.sleep(.05)
    group = (project / ".group-missing").read_text().strip()
    scope = Path("/sys/fs/cgroup" + group.split("::")[1])
    require(scope.exists() and scope.parent.name.startswith("loomtest"), "Expected a running managed scope")
    require((scope.parent / "memory.max").read_text().strip() == str(256 << 20), "Default cap missing")
    require((scope.parent / "memory.swap.max").read_text().strip() == "0", "Default swap cap missing")
    # Fixture waits up to 10 s without a release signal. Its 4 s lease must end it first.
    start = time.monotonic()
    idle(s.host, [session], timeout=8)
    require(1 < time.monotonic() - start < 8, "Unexpected lifetime")
    for _ in range(20):
        if resource(s, session, "status")["state"] == "closed":
            break
        time.sleep(.1)
    else:
        raise RuntimeError("Expired booking still charged")
    require(not scope.exists(), "Expired scope still present")
    require(resource(s, session, "release")["state"] == "released", "Expired binding not cleared")
    print("PASS: timed scope stopped and reservation reclaimed")


def main(pool, fixture):
    with probe("manager", TESTS / "resource-manager", fixture=fixture, pool=pool) as (s, root):
        session = s.session("asker")
        request(s.host, "PATCH", f"/api/session/{session}", {"permissions": [
            {"action": "*", "resource": "*", "effect": "allow"}]})
        result = resource(s, session, "reserve", capacity="all", duration="unlimited")
        require(result["state"] == "granted" and result["cpu"] == 2, "Missing exclusive grant")
        granted = threading.Event()
        with ThreadPoolExecutor(1) as executor:
            peer = executor.submit(competing_host, pool, fixture, granted)
            reader = s.session("reader")
            for _ in range(30):
                if peer.done():
                    peer.result()
                if resource(s, reader, "inspect")["waiting"] == 1:
                    break
                time.sleep(.2)
            else:
                raise RuntimeError("No queued peer")
            job = secrets.token_hex(8)
            s.jobs[job] = {"compatibilityShell": True}
            (root / "jobs.json").write_text(json.dumps(s.jobs))
            request(s.host, "POST", f"/api/session/{session}/prompt", {"text": "LOOM_HARNESS_JOB:" + job})
            project = root / "project"
            try:
                for _ in range(100):
                    if (project / ".starts").exists():
                        break
                    time.sleep(.05)
                if not (project / ".starts").exists():
                    trace = [e["data"] for e in events(root) if e["type"] == "tool-after"
                             and e["data"].get("tool") == "shell"]
                    raise RuntimeError("No managed shell start: " + json.dumps(trace)[-1800:])
                group = (project / ".group-missing").read_text().strip()
                parent = Path("/sys/fs/cgroup" + group.split("::")[1]).parent
                require(parent.name.startswith("loomtest") and parent.name.endswith(".slice")
                        and parent.parent.name.endswith(".slice"), "Managed shell outside booking")
                require((parent / "memory.max").read_text().strip() == str(512 << 20), "Wrong booking limit")
                for unit in (parent, parent.parent):
                    require((unit / "memory.swap.max").read_text().strip() == "0", "Expected zero swap at " + unit.name)
                require(not peer.done(), "Granted while running")
            finally:
                (project / ".release").touch()
            idle(s.host, [session])
            require(resource(s, session, "status")["state"] == "active", "No managed launch")
            granted.set()
            require(resource(s, session, "release")["state"] == "released", "First release failed")
            peer.result()
            require(resource(s, reader, "inspect")["free"] == [2, 512], "Leaked capacity")
            print("PASS: shared pool, busy, FIFO wait, managed shell, release and peer continuation")
        local = root / "project" / ".loom.local.yaml"
        local.write_text("resources: {defaults: {memory: 384MiB}}\n")
        require(resource(s, reader, "inspect")["defaults"]["memory"] == "384MiB", "Stale defaults")
        local.write_text("resources: {defaults: {memory: 256MiB}}\n")
        timed_run(s, session, root)
        require(resource(s, reader, "inspect")["free"] == [2, 512], "Expired capacity not returned")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as pool, tempfile.TemporaryDirectory(dir=TESTS) as temp:
        try:
            main(pool, provider(temp))
        finally:
            name = "loomtest" + "".join(c for c in Path(pool).name if c.isalnum())
            subprocess.run(["systemctl", "--user", "stop", name + ".slice"], check=False)
