"""Focused qualified-host compatibility witness (introduced for 2.4.2; now the
witness for the single qualified host in host_versions.HOST_VERSION) through the packed plugin and native host.

No production automation or evaluator implementation is activated. Only the
explicit disposable compatibility agent registers two test automations, one
deleted before its due time, one one-shot scripted local child.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_instruction_variants import idle, request, verify_host_version
from installed_native_review import ReviewScenario, wait_for
from installed_questions import audit_session, event_count, events

from host_versions import HOST_VERSION as HOST, SDK_VERSION
FIXTURE = "loom.opencode242.compatibility.fixture"


def native_event(event, name, session):
    return (event["type"] == "native-event" and event["data"].get("type") == name
            and event["data"]["data"].get("sessionID") == session)


def provider_rows(root, session, offset=0):
    return [e["data"] for e in events(root, after=offset) if e["type"] == "provider-request"
            and e["data"].get("headers", {}).get("x-opencode-session-id") == session]


def companion_events(root, kind):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        path = root / "compatibility.ndjson"
        if path.exists():
            rows = [json.loads(line) for line in path.read_text().splitlines() if line]
            require(not any(row["type"] == "probe-failed" for row in rows),
                    "Native compatibility API probe failed: " + repr(rows))
            found = [row["data"] for row in rows if row["type"] == kind]
            if found:
                return found[-1]
        time.sleep(.05)
    raise RuntimeError("Missing compatibility probe receipt: " + kind)


def child_notices(root, parent, child, offset):
    return [e["data"]["data"]["item"]["payload"] for e in events(root, after=offset)
            if native_event(e, "session.inbox.enqueued", parent)
            and e["data"]["data"].get("item", {}).get("type") == "synthetic"
            and e["data"]["data"]["item"].get("payload", {}).get("metadata", {}).get("source") == "subagent"
            and e["data"]["data"]["item"]["payload"]["metadata"].get("childID") == child]


def wait_child_notice(root, parent, child, offset, state):
    deadline = time.monotonic() + 30
    pattern = 'kind="subagent" sessionID="' + child + '" state="' + state + '"'
    while time.monotonic() < deadline:
        matching = [p for p in child_notices(root, parent, child, offset) if pattern in p["text"]]
        if matching:
            return matching[-1]
        time.sleep(.05)
    raise RuntimeError("Missing actual child report state " + state + ": " + repr(child_notices(root, parent, child, offset)))


def run(args):
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False)
    report = {"status": "UNPROVEN", "host": HOST, "checks": [],
              "limits": ["Scripted local provider only; no real inference or production scheduling.",
                         "Promise cancellation is a waiter, not mutation rollback or Session cancellation.",
                         "Agent instruction delivery is not model compliance.",
                         "Silent automation children retain native parentage; no trusted engineering-purpose classification."]}
    host = None
    try:
        report["candidate"] = installed_plugin_inventory(args.artifact.resolve(), args.plugin.resolve(),
                                                          args.expect_plugin_version, SDK_VERSION)
        report["source_head"] = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        runtime = ["server.ts", *[str(p.relative_to(repo)) for p in (repo / "src").rglob("*") if p.is_file()]]
        require(all((repo / name).read_bytes() == (args.plugin / name).read_bytes() for name in runtime),
                "Installed runtime bytes differ from checkout")
        report["fixture_sha256"] = {name: hashlib.sha256((repo / name).read_bytes()).hexdigest()
            for name in ("tests/installed_opencode_242.py", "tests/opencode-242-host/server.ts",
                         "tests/question-host/server.ts", "tests/question-host/review-script.ts")}
        with tempfile.TemporaryDirectory(prefix="loom-opencode242-") as temp, audit_session(Path(temp).resolve()) as audit:
            root = Path(temp).resolve()
            project = root / "project"
            project.mkdir()
            env = isolated_environment(root)
            env["LOOM_QUESTION_FIXTURE"] = env["LOOM_OPENCODE_242_FIXTURE"] = str(root)
            version = subprocess.check_output([str(args.opencode.resolve()), "--version"], env=env, text=True, timeout=15).strip()
            verify_host_version(version, HOST)
            report["observed_host"] = version
            allow = [{"action": "*", "resource": "*", "effect": "allow"}]
            config = {"plugins": ["*", str(args.plugin.resolve()), str(repo / "tests/question-host"),
                                 str(repo / "tests/opencode-242-host")],
                      "agents": {name: {"description": "Disposable compatibility agent", "mode": mode,
                          "model": "question-fixture/reader", "system": "Follow the local qualification script.",
                          "permissions": allow} for name, mode in (("general", "primary"), ("reviewer", "subagent"),
                          ("compat-wait", "primary"),
                          ("compat-automation", "primary"))},
                      "model": "question-fixture/reader", "update": "disable", "share": "disabled",
                      "automations": True, "compaction": {"background": False}}
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(json.dumps(config))
            (project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\n")
            (root / "jobs.json").write_text("{}")
            subprocess.run(["git", "init", "-q", str(project)], env=env, check=True, timeout=10)
            try:
                host = PrivateHost(str(args.opencode.resolve()), project, env, output, "compatibility")
                require(json.loads(host.get("/api/info", "info"))["version"] == HOST, "Wrong actual server")
                host.wait_roster("/api/plugin", "plugins", lambda rows: all(any(
                    p.get("id") == ident and p.get("state", {}).get("status") == "active" for p in rows)
                    for ident in ("loom", "loom.question.fixture", FIXTURE)))
                companion_events(root, "fixture-ready")
                roster = host.wait_roster("/api/agent", "agents", lambda rows: all(any(
                    row.get("id") == "compat-" + prefix.lower() and row.get("instructions") == {
                        "selected": "COMPAT_AGENT_" + prefix + "_SELECTED",
                        "unselected": "COMPAT_AGENT_" + prefix + "_UNSELECTED"} for row in rows)
                    for prefix in ("A", "B")))
                report["native_agent_roster_verified"] = True
                s = ReviewScenario(host, root)
                def check(name, **evidence):
                    report["checks"].append({"name": name, "status": "PASS", **evidence})
                    print("PASS " + name, flush=True)
                def prompt(session, text):
                    start = event_count(root)
                    request(host, "POST", f"/api/session/{session}/prompt", {"text": text})
                    wait_for(root, lambda e: native_event(e, "session.execution.succeeded", session), offset=start)
                    idle(host, [session])
                    result = provider_rows(root, session, start)
                    require(result, "No actual provider input observed")
                    return result

                # Agent-selected rules must reach actual provider inputs, not merely the roster.
                treatment = s.create("compat-a")
                first = prompt(treatment, "Initial compatibility instruction")
                system = json.dumps([m for p in first for m in p["prompt"] if m["role"] == "system"])
                require("COMPAT_AGENT_A_SELECTED" in system and "COMPAT_AGENT_B_SELECTED" not in system,
                        "Native selected agent instruction missing or foreign")
                request(host, "POST", f"/api/session/{treatment}/agent", {"agent": "compat-b"})
                switched = prompt(treatment, "Switch compatibility instruction")
                switched_input = json.dumps([p["prompt"] for p in switched])
                require("COMPAT_AGENT_A_UNSELECTED" in switched_input and "COMPAT_AGENT_B_SELECTED" in switched_input,
                        "Native agent change did not deliver selected/unselected update")
                compact_start = event_count(root)
                request(host, "POST", f"/api/session/{treatment}/compact", {})
                wait_for(root, lambda e: native_event(e, "session.compaction.ended", treatment), offset=compact_start)
                idle(host, [treatment])
                compacted = prompt(treatment, "After compatibility compaction")
                system = json.dumps([m for p in compacted for m in p["prompt"] if m["role"] == "system"])
                require("COMPAT_AGENT_B_SELECTED" in system and "COMPAT_AGENT_A_SELECTED" not in system,
                        "Native active agent instruction was lost or stale after compaction")
                check("native-agent-selected-unselected-and-postcompaction", session=treatment)

                # A live wait must reject after cancellation while its target remains alive.
                held = s.create()
                job, held_start = s.begin(held, 'return "COMPAT_WAIT_TARGET_DONE"', hold="before")
                wait_for(root, lambda e: e["type"] == "provider-held" and e["data"].get("job") == job, offset=held_start)
                (root / "wait-target").write_text(held)
                waiter = s.create("compat-wait")
                waiter_start = event_count(root)
                request(host, "POST", f"/api/session/{waiter}/prompt", {"text": "Cancel only the compatibility wait"})
                waiting = companion_events(root, "wait-started")
                require(waiting == {"target": held, "caller": waiter}
                        and held in request(host, "GET", "/api/session/active"),
                        "Native wait target was not genuinely running")
                (root / "abort-wait").touch()
                rejected = companion_events(root, "wait-rejected")
                require(rejected["target"] == held and rejected["caller"] == waiter and rejected["rejected"]
                        and held in request(host, "GET", "/api/session/active"),
                        "Aborting waiter affected target execution or lacked rejection")
                wait_for(root, lambda e: native_event(e, "session.execution.succeeded", waiter), offset=waiter_start)
                s.release(job)
                wait_for(root, lambda e: native_event(e, "session.execution.succeeded", held), offset=held_start)
                idle(host, [waiter, held])
                check("inflight-promise-wait-aborts-without-interrupting-target", **rejected)

                # Ordinary child text containing the old heuristic heading is NOT live work.
                parent = s.create()
                quote_start = event_count(root)
                quoted = "Quoted text, not a job.\n\nBackground work still running:\nnone"
                child = s.dispatch(parent, s.add(finalText=quoted))["child_session_id"]
                quote_notice = wait_child_notice(root, parent, child, quote_start, "completed")
                require(quote_notice["metadata"]["state"] == "completed" and quoted in quote_notice["text"]
                        and not any('state="running"' in p["text"].splitlines()[0]
                                    for p in child_notices(root, parent, child, quote_start)),
                        "A quoted heading incorrectly produced a running report")
                check("quoted-heading-is-not-background-work", parent=parent, child=child)

                # A real timed-out foreground shell is still running when the
                # child settles. Parent report must say running while client
                # metadata describes the completed child turn. Release the
                # actual file barrier, then observe the later completed report.
                shell_parent = s.create()
                shell_start = event_count(root)
                shell_child = s.dispatch(shell_parent, s.add(compatibilityShell=True,
                    finalText="Compatibility shell handback"), background=True)["child_session_id"]
                shell_result = wait_for(root, lambda e: e["type"] == "tool-after"
                    and e["data"].get("sessionID") == shell_child and e["data"].get("tool") == "shell",
                    offset=shell_start)["data"]
                metadata = shell_result.get("result", {}).get("metadata", {})
                require(shell_result.get("status") == "completed" and metadata.get("status") == "running"
                        and isinstance(metadata.get("shellID"), str),
                        "Timed-out shell did not return a live native background handle")
                running = wait_child_notice(root, shell_parent, shell_child, shell_start, "running")
                require(running["metadata"]["state"] == "completed" and metadata["shellID"] in running["text"]
                        and not any(f'sessionID="{shell_child}" state="completed"' in p["text"]
                                    for p in child_notices(root, shell_parent, shell_child, shell_start)),
                        "Live shell was not represented by actual outstanding work")
                (project / ".loom-compat-shell-release").touch()
                shell_notice = wait_for(root, lambda e: native_event(e, "session.inbox.enqueued", shell_child)
                    and e["data"]["data"].get("item", {}).get("payload", {}).get("metadata", {}).get("shellID") == metadata["shellID"],
                    offset=shell_start)["data"]["data"]["item"]["payload"]
                require(shell_notice["metadata"]["state"] == "completed" and "COMPAT_SHELL_FINISHED" in shell_notice["text"],
                        "Real background shell did not finish after releasing its barrier")
                complete = wait_child_notice(root, shell_parent, shell_child, shell_start, "completed")
                require(complete["metadata"]["state"] == "completed", "Final child completion metadata changed")
                idle(host, [shell_parent, shell_child])
                check("timeout-background-shell-and-outstanding-child-report", parent=shell_parent,
                      child=shell_child, shell_id=metadata["shellID"])

                # The same native reviewer runs under a plugin-created
                # one-shot automation, but the parent must not be notified or woken.
                require(json.loads(host.get("/api/experimental/automation", "automation-before"))["data"] == [],
                        "Loom registered a native automation during earlier work")
                owner = s.create("compat-automation")
                auto_start = event_count(root)
                prompt(owner, "Create only the compatibility automation")
                created = companion_events(root, "automation-created")
                require(created["owner"] == owner and created["due"] != created["deleted"],
                        "Plugin automation CRUD did not preserve owner identity")
                admitted = wait_for(root, lambda e: e["type"] == "native-event"
                    and e["data"].get("type") == "session.inbox.enqueued"
                    and e["data"]["data"].get("item", {}).get("payload", {}).get("metadata", {}).get("automation", {}).get("id") == created["due"],
                    offset=auto_start)["data"]["data"]
                auto_child = admitted["sessionID"]
                child_info = request(host, "GET", "/api/session/" + auto_child)
                require(child_info.get("parentID") == owner and child_info.get("agent") == "reviewer"
                        and auto_child != owner, "Automation did not create its own actual child")
                wait_for(root, lambda e: native_event(e, "session.execution.succeeded", auto_child), offset=auto_start)
                idle(host, [auto_child, owner])
                inventory = json.loads(host.get("/api/experimental/automation", "automation-after"))["data"]
                require(len(inventory) == 1 and inventory[0]["id"] == created["due"]
                        and inventory[0]["status"] == "done" and inventory[0]["runCount"] == 1,
                        "One-shot native automation failed to settle or deleted future remained")
                require(provider_rows(root, auto_child, auto_start)
                        and len(provider_rows(root, owner, auto_start)) == 1
                        and not child_notices(root, owner, auto_child, auto_start),
                        "Silent automation child did not run, or woke/notified its parent")
                check("plugin-automation-crud-and-silent-child", **created, child=auto_child)
                report["status"] = "PASS"
            finally:
                if host is not None:
                    host.close()
                    host = None
                try:
                    final = audit.finalize(output / "audit.ndjson")
                    report["audit_sha256"] = final.sha256
                    report["audit_receipts"] = len(final.events)
                    shutil.copyfile(root / "compatibility.ndjson", output / "compatibility.ndjson")
                except Exception as error:
                    report["status"] = "FAIL"
                    report["audit_error"] = str(error)
                    raise
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = str(error)
    finally:
        if host is not None:
            host.close()
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--opencode", type=Path, required=True)
    parser.add_argument("--plugin", type=Path, required=True)
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--repository", type=Path, required=True)
    parser.add_argument("--expect-plugin-version", required=True)
    parser.add_argument("--report-directory", type=Path, required=True)
    raise SystemExit(0 if run(parser.parse_args())["status"] == "PASS" else 1)
