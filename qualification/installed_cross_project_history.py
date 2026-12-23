"""Qualify cross-project retrieval with two installed OpenCode processes.

On Linux with /proc, git and opencode on PATH (verified with OpenCode 2.6.6),
run from a checkout after bun install:

    python3 qualification/installed_cross_project_history.py

Two servers load a snapshot of this checkout in separate Git projects with a disposable
shared HOME, XDG profile and dashboard port. The private scripted provider
calls the real Loom tool. The test uses no model inference or database writes
outside the normal OpenCode and Loom APIs.

Compare every catalog page with the native inventory, open each result and
timed call, check family coverage, and verify that recordless sessions remain unmatched. Repeat
after the owner exits and the peer takes its port, then restart both servers
in reverse order with the same stores. A passing run ends with 56 sessions
across both projects, including children, archived roots and new writes.
"""
from __future__ import annotations

import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from contextlib import ExitStack, closing, contextmanager
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request

REPO = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(REPO / "tests"))
from installed_host_smoke import PrivateHost, isolated_environment, require
from installed_questions import Scenario, audit_session, request


def prepare(root, env, port):
    # Keep the same plugin bytes across restarts and ownership transfers,
    # even when the checkout is being edited during a long qualification.
    candidate = root / "candidate"
    candidate.mkdir()
    for filename in ("server.ts", "package.json"):
        shutil.copyfile(REPO / filename, candidate / filename)
    for directory in ("src", "tests/question-host"):
        shutil.copytree(REPO / directory, candidate / directory)
    (candidate / "node_modules").symlink_to(REPO / "node_modules", target_is_directory=True)
    config = {
        "plugins": ["*", {"package": str(candidate), "options": {"dashboardPort": port}},
                    str(candidate / "tests/question-host")],
        "agents": {"question-reader": {"description": "Scripted reader", "mode": "primary",
                                       "model": "question-fixture/reader", "system": "Run the fixture job."}},
        "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False,
    }
    (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
    for label in ("A", "B"):
        project = root / label / "project"
        project.mkdir(parents=True)
        subprocess.run(["git", "init", "-q"], cwd=project, env=env, check=True)
        # Different root commits force distinct OpenCode projects even in the same second.
        subprocess.run(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                        "commit", "--allow-empty", "-qm", label], cwd=project, env=env, check=True)
        (project / ".loom.yaml").write_text(
            "agents:\n  question-reader:\n    roles: [implementation]\nledger:\n  capture: automatic\n")
        (project.parent / "jobs.json").write_text("{}")
    return candidate


@contextmanager
def server(binary, root, env, label):
    fixture = root / label
    with closing(PrivateHost(binary, fixture / "project", {**env, "LOOM_QUESTION_FIXTURE": str(fixture)},
                             root, label)) as host:
        host.wait_roster("/api/plugin", "plugins", lambda plugins: {"loom", "loom.question.fixture"} <= {
            p["id"] for p in plugins if p.get("state", {}).get("status") == "active"})
        yield host


def publish(host, expected, restarted):
    """Record actual tool results. The native ID and the independent marker both have to survive."""
    fixture = host.project.parent
    scenario = Scenario(host, fixture)
    parent = None
    roles = ["restart"] if restarted else ["root", "child", "archived", "empty"]
    if host.label == "B" and not restarted:
        # Push A's original results beyond the first 50-item page of the real host catalog.
        roles.extend(f"empty {i}" for i in range(46))
    with audit_session(fixture):
        for role in roles:
            title = f"History {host.label} {role}"
            session = request(host, "POST", "/api/session", {
                "agent": "question-reader", "title": title, "model": {"providerID": "question-fixture", "id": "reader"},
                **({"parentID": parent} if role == "child" else {"location": {"directory": str(host.project)}}),
            })
            sid = session["id"]
            if role == "root":
                parent = sid
            if role == "child":
                require(session.get("parentID") == parent, "Native child did not belong to its parent")
            marker = None
            if not role.startswith("empty"):
                # The final marker can only be read by opening the record beyond the list excerpt.
                marker = f"Evidence {host.label} {role} " + ("sample " * 32) + f"end {host.label} {role}"
                result = scenario.invoke(sid, "record", {"operation": "add", "kind": "result",
                                                         "session_only": True, "statement": marker})
                require(result["session_id"] == sid and result["data"]["statement"] == marker,
                        f"{title} did not write the expected Loom record")
            if role == "archived":
                request(host, "PATCH", f"/api/session/{sid}", {"archived": True})
            expected[title] = (sid, marker)


def dashboard(host, origin, route, body):
    # A service-mode owner is managed by the OpenCode CLI, with no child process here.
    require(host.proc is None or host.proc.poll() is None, "Dashboard owner exited")
    req = Request(origin + route, data=json.dumps(body).encode(), headers={
        "Origin": origin, "Content-Type": "application/json", "x-loom-catalog": "1",
    })
    with host.opener.open(req, timeout=15) as response:
        raw = response.read(2 * 1024 * 1024 + 1)
    require(len(raw) <= 2 * 1024 * 1024, f"{route} exceeded the qualification read budget")
    return json.loads(raw)


def wait_dashboard(host, origin):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        try:
            status = dashboard(host, origin, "/dashboard/status", {})
        except (URLError, ConnectionError):
            # The previous listener closed and the remaining host has not yet bound the port.
            time.sleep(.1)
            continue
        if status["state"] != "starting":
            require(status["state"] == "available", f"Placement unavailable: {status}")
            for path, route in [("/", b"/catalog/all"), ("/journal", b"/catalog/sessions")]:
                with host.opener.open(origin + path, timeout=15) as response:
                    require(route in response.read(1024 * 1024), f"Wrong dashboard served at {path}")
            print(f"OpenCode {status['host']['version']} with owner {host.label}", flush=True)
            return
        time.sleep(.1)
    raise RuntimeError(f"Dashboard did not become ready on project {host.label}")


def pages(host, origin, route, key, **body):
    seen = set()
    while True:
        page = dashboard(host, origin, route, body)
        require(page.get("status") == "page", f"{route} returned {page.get('status')}, {page.get('reason')}")
        yield from page[key]
        token = page["next"]
        if token is None:
            return
        require(isinstance(token, str) and token and token not in seen and len(seen) < 100,
                f"{route} did not terminate")
        seen.add(token)
        body = {**({"handle": body["handle"]} if "handle" in body else {}), "continuation": token}


def detail(owner, origin, handle, fact):
    result = dashboard(owner, origin, "/catalog/history/entry", {"handle": handle, "entry": fact["entry"]})
    if result.get("status") != "ok":
        status = dashboard(owner, origin, "/dashboard/status", {})
        raise RuntimeError(f"Could not open {fact['kind']} detail: {result.get('status')}, placement {status}")
    require(all(result["entry"][k] == fact[k] for k in ("kind", "agent", "recorded_at")),
            f"Detail differs from the selected {fact['kind']} fact")
    return result["entry"]["body"]


def verify(owner, origin, expected, stage, native_request=request):
    native = native_request(owner, "GET", "/api/session?limit=100")
    require(len(native) == len(expected) and {s["title"]: s["id"] for s in native} ==
            {title: sid for title, (sid, _) in expected.items()}, f"{stage} native inventory mismatch")
    require(len({s["projectID"] for s in native}) == len({s["location"]["directory"] for s in native}),
            "Project identity was shared between the two Git repositories")
    archived = {s["title"] for s in native_request(owner, "GET", "/api/session?archived=true")}
    require(archived == {title for title in expected if title.endswith(" archived")}, "Archive mismatch")
    children = {s["title"] for s in native if s.get("parentID")}
    rows = list(pages(owner, origin, "/catalog/all", "sessions"))
    require(len(rows) == len(native) and {r["title"] for r in rows} == set(expected),
            f"{stage} catalog differs from the native inventory, returned {[r['title'] for r in rows]}")
    require(len({r["handle"] for r in rows}) == len(rows), "Session handles collided")
    for row in rows:
        title, handle = row["title"], row["handle"]
        require(row["archived"] == (title in archived) and row["child"] == (title in children),
                f"{stage} wrong session metadata for {title}")
        marker = expected[title][1]
        if marker is None:
            unmatched = dashboard(owner, origin, "/catalog/history", {"handle": handle})
            if unmatched.get("status") != "unmatched" or unmatched.get("facts"):
                status = dashboard(owner, origin, "/dashboard/status", {})
                raise RuntimeError(f"{stage} expected unmatched {title}, got {unmatched.get('status')}, placement {status}")
            continue
        facts = list(pages(owner, origin, "/catalog/history", "facts", handle=handle))
        results = [f for f in facts if f["kind"] == "result"]
        require(len(results) == 1 and results[0]["fields"]["excerpt"] == marker[:200],
                f"{stage} wrong retained history for {title}")
        require(detail(owner, origin, handle, results[0])["text"] == marker,
                f"{stage} wrong full record for {title}")
        body = {"handle": handle}
        for _ in range(100):
            family = dashboard(owner, origin, "/catalog/family", body)
            if family.get("status") != "reading":
                break
            body["report"] = family["report"]
        require(family.get("status") == "page" and family["totals"]["records"] > 0,
                f"{stage} family activity not available for {title}: {family.get('status')}")
        # The scripted families contain only roots and direct children. A leaf
        # must never count its parent, siblings or the other Git project.
        size = 1 + sum(s.get("parentID") == expected[title][0] for s in native)
        require(family["coverage"] == {"total": size, "counted": size} and family["totals"]["finished"] >= size,
                f"{stage} incomplete or mixed family for {title}: {family['coverage']}")
        exact = dashboard(owner, origin, "/catalog/all", {"session": expected[title][0]})
        require([r["title"] for r in exact["sessions"]] == [title], f"{stage} direct session lookup failed")
        calls = list(pages(owner, origin, "/catalog/history", "facts", handle=exact["sessions"][0]["handle"],
                           tool="execute", kind="tool-finished"))
        require(all(f["fields"]["tool"] == "execute" and f["kind"] == "tool-finished" for f in calls),
                f"{stage} exact tool filter returned another event")
        require(len(calls) == 1, f"{stage} missing or duplicate native tool finish for {title}")
        call = detail(owner, origin, exact["sessions"][0]["handle"], calls[0])
        require(call["status"] == "completed" and type(call.get("elapsed_ms")) is int and call["elapsed_ms"] >= 0,
                f"{stage} missing completed tool duration for {title}")
    print(f"{stage} passed for {len(rows)} sessions", flush=True)


def run(root):
    binary = shutil.which("opencode")
    require(binary, "Put the installed OpenCode executable on PATH")
    env = isolated_environment(root)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    prepare(root, env, port)
    expected = {}
    for first, second in ("AB", "BA"):
        restarted = first == "B"
        with ExitStack() as primary:
            owner = primary.enter_context(server(binary, root, env, first))
            wait_dashboard(owner, origin)
            if restarted:
                verify(owner, origin, expected, "B alone after restart")
            publish(owner, expected, restarted)
            verify(owner, origin, expected, f"{first} before peer startup")
            with server(binary, root, env, second) as peer:
                require(owner.proc.pid != peer.proc.pid, "Expected distinct server processes")
                publish(peer, expected, restarted)
                verify(owner, origin, expected, f"{first} with {second} live")
                require(peer.proc.poll() is None, "Peer stopped prematurely")
                primary.close()
                wait_dashboard(peer, origin)
                verify(peer, origin, expected, f"{second} after {first} exited")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="loom-installed-history-") as directory:
        run(Path(directory).resolve())
