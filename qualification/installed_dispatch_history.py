"""Verify OpenCode's dispatch history with the scripted provider on Linux.

Run python3 qualification/installed_dispatch_history.py with git and opencode
on PATH. Use two disposable projects in one private profile. All sessions,
tool calls, lifecycle events and idle transitions come from OpenCode.
"""
from __future__ import annotations

import json
import shutil
import socket
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from installed_cross_project_history import (
    audit_session, dashboard, isolated_environment, prepare, request, require, server, wait_dashboard,
)
from installed_native_review import ReviewScenario, events, idle, wait_for


def exercise(host):
    fixture = host.project.parent
    with audit_session(fixture):
        s = ReviewScenario(host, fixture)
        parent = s.create()
        child = s.dispatch(parent, s.add(finalText="Done"))["child_session_id"]
        held = s.add(nativeCalls=[{"tool": "read", "input": {"path": "evidence-b.txt"}}], hold="after")
        resumed = s.dispatch(parent, held, background=True, child=child)
        require(resumed["child_session_id"] == child, "Native tool did not resume its requested recipient")
        wait_for(fixture, lambda e: e["type"] == "provider-held" and e["data"].get("job") == held)
        try:
            reply = request(host, "POST", f"/api/session/{child}/interrupt")
            require(reply.get("interrupted") is True, "Host did not accept the interrupt")
        finally:
            s.release(held)
        idle(host, [parent, child])
        owned = s.invoke(parent, "dispatch", {"agent": "reviewer", "description": "Owned",
                                              "prompt": "LOOM_HARNESS_JOB:" + s.add(finalText="Done")})
        recipient = owned["child_session_id"]
        wait_for(fixture, lambda e: e["type"] == "native-event"
                 and e["data"]["type"] == "session.execution.succeeded"
                 and e["data"]["data"].get("sessionID") == recipient)
        idle(host, [parent, recipient])
        # Request an absent child in the disposable profile. The native tool
        # rejects this call. It must not count as another resumed execution.
        s.submit(parent, s.add(nativeCalls=[{"tool": "subagent", "input": {
            "agent": "reviewer", "description": "Absent recipient", "sessionID": "ses_nonexistent",
            "prompt": "LOOM_HARNESS_JOB:" + s.add(finalText="Unexpected"),
        }}]))
        wait_for(fixture, lambda e: e["type"] == "tool-after" and e["data"].get("tool") == "subagent"
                 and e["data"].get("status") == "error")
        idle(host, [parent])
        expected = [(e["data"]["type"].split(".")[-1], e["data"]["created"]) for e in events(fixture)
                    if e["type"] == "native-event" and e["data"]["data"].get("sessionID") in (child, recipient)
                    and e["data"]["type"] in ("session.execution.succeeded", "session.execution.interrupted")]
        require([kind for kind, _ in expected] == ["succeeded", "interrupted", "succeeded"],
                "Native trace did not contain the scripted execution outcomes")
        return parent, expected


def verify(host, origin, parent, expected):
    sessions = dashboard(host, origin, "/catalog/all", {"session": parent})["sessions"]
    require(len(sessions) == 1, "Parent lookup failed")
    handle = sessions[0]["handle"]
    body = {"handle": handle}
    for _ in range(100):
        report = dashboard(host, origin, "/catalog/family", body)
        if report.get("status") != "reading":
            break
        body["report"] = report["report"]
    require(report.get("status") == "page", "Family activity unavailable")
    totals = report["dispatch"]
    for field, value in {"total": 4, "confirmed": 3, "new": 2, "resume": 1, "aborted": 1, "unsuccessful": 1,
                         "succeeded": 2, "timed": 3, "distinctChildren": 2}.items():
        require(totals[field] == value, f"Incorrect {field} in {totals}")
    body["report"] = report["report"]
    rows = dashboard(host, origin, "/catalog/dispatches", body)["rows"]
    require(len(rows) == 4 and all(secret not in json.dumps(rows) for secret in ("LOOM_HARNESS_JOB", "ses_nonexistent")),
            "Unexpected dispatch data")
    failed = rows.pop(0)
    require(failed["outcome"] == "unsuccessful" and failed["agent"] == "reviewer" and not failed["confirmed"]
            and failed["call_status"] == "error" and failed["elapsed_ms"] is None and failed["call_ms"] >= 0,
            "Incorrect status or child duration for a rejected call")
    for row, (state, ended) in zip(reversed(rows), expected):
        started = datetime.fromisoformat(row["started_at"].replace("Z", "+00:00"))
        finished = datetime.fromtimestamp(ended / 1000, timezone.utc).isoformat(timespec="milliseconds")
        require(row["agent"] == "reviewer" and row["child"] and row["call_status"] == "completed",
                "Recipient or tool receipt unavailable")
        require(row["outcome"] == ("aborted" if state == "interrupted" else "succeeded")
                and row["finished_at"] == finished.replace("+00:00", "Z")
                and row["elapsed_ms"] == ended - round(started.timestamp() * 1000),
                "Outcome or elapsed time disagrees with independent host events")
        detail = dashboard(host, origin, "/catalog/history/entry",
                           {"handle": row["session"]["handle"], "entry": row["entry"]})
        require(detail.get("entry", {}).get("kind") == "tool-started", "Dispatch drill-down failed")
    selected = dashboard(host, origin, "/catalog/dispatches", {**body, "mode": "resume", "outcome": "aborted"})
    require(selected["total"] == 1 and selected["rows"][0]["elapsed_ms"] > selected["rows"][0]["call_ms"],
            "Interrupted background execution was confused with call time")
    print(f"Verified new, resumed, interrupted, rejected and Loom-owned dispatches on {host.label}", flush=True)


def run(root):
    binary = shutil.which("opencode")
    require(binary, "Put the installed OpenCode executable on PATH")
    env = isolated_environment(root)
    env["OPENCODE_FILEWATCHER_DISABLE"] = "1"
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    origin = f"http://127.0.0.1:{port}"
    prepare(root, env, port)
    (root / "A" / "project" / "evidence-b.txt").write_text("disposable")
    path = Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json"
    config = json.loads(path.read_text())
    config["agents"] = {agent: {"description": "Fixture", "mode": mode, "model": "question-fixture/reader",
                                "system": "Follow the fixture job.",
                                "permissions": [{"action": "*", "resource": "*", "effect": "allow"}]}
                        for agent, mode in [("general", "primary"), ("reviewer", "subagent")]}
    path.write_text(json.dumps(config))
    for name in ("A", "B"):
        (root / name / "project" / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\n")
    with server(binary, root, env, "A") as writer:
        wait_dashboard(writer, origin)
        parent, expected = exercise(writer)
        verify(writer, origin, parent, expected)
    with server(binary, root, env, "B") as reader:
        wait_dashboard(reader, origin)
        verify(reader, origin, parent, expected)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="loom-installed-dispatch-") as directory:
        run(Path(directory).resolve())
