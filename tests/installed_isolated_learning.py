"""Installed Loom-owned dispatch, participating evidence and isolated learning.

One unmodified OpenCode host runs ordinary engineering and a separate restricted
learning recipient. The external providers are scripted and local. Native tools,
dispatch identities, Session lifecycle, Loom stores/readers and the restricted
execution consumer are real. Scripted results never qualify genuine reasoning.
"""
from __future__ import annotations

import argparse
from contextlib import closing
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
import resource
import shutil
import sqlite3
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from host_versions import SDK_VERSION
from installed_evaluator_execution import (
    Case, PROVIDER, assert_admissions, assert_retrospective_delivery, inventory, method, until,
)
from installed_evaluator_interpretations import report_query
from installed_host_smoke import installed_plugin_inventory, isolated_environment, require
from installed_incremental_learning import assert_idle_driver, checkpoint_identity, member_sources, settled, snapshot
from installed_instruction_variants import verify_host_version
from installed_learning_purpose import blocked, native_handbacks
from installed_native_review import HOST, ReviewScenario, wait_for
from installed_questions import audit_session, event_count, events, idle, request, result_value


def encoded(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def owned_dispatches(observed, parent=None):
    result = []
    for event in observed:
        data = event.get("data", {})
        if event.get("type") != "tool-after" or data.get("tool") not in ("loom.dispatch", "loom_dispatch"):
            continue
        if parent is not None and data.get("sessionID") != parent:
            continue
        require(data.get("status") == "completed", "Owned engineering dispatch did not complete its admission")
        value = result_value(event)
        require(isinstance(value.get("dispatch_id"), str) and value["dispatch_id"]
                and isinstance(value.get("child_session_id"), str) and value["child_session_id"],
                "Owned dispatch omitted its exact durable identity or native child")
        result.append({"dispatch_id": value["dispatch_id"], "child_session_id": value["child_session_id"],
                       "parent_session_id": data["sessionID"], "message_id": data.get("messageID"),
                       "call_id": data.get("id"), "agent": data.get("agent"), "result": value})
    require(len({item["dispatch_id"] for item in result}) == len(result), "Owned dispatch identities collided")
    return result


def assert_concurrent_dispatch_identity(observed, dispatches, parent):
    """2.4.2 inner invocations differ from their shared observed execute row."""
    require(len(dispatches) == 2 and all(row["parent_session_id"] == parent for row in dispatches),
            "Concurrent dispatches lost their native parent")
    messages = {row["message_id"] for row in dispatches}
    agents = {row["agent"] for row in dispatches}
    calls = {row["call_id"] for row in dispatches}
    require(len(messages) == len(agents) == 1 and all(messages) and all(agents)
            and len(calls) == 2 and all(isinstance(call, str) and call for call in calls),
            "Concurrent native inner dispatch identities are not unique within one actor/message")
    outer = [event["data"] for event in observed if event.get("type") == "tool-before"
             and event.get("data", {}).get("tool") == "execute"
             and event["data"].get("sessionID") == parent
             and event["data"].get("messageID") in messages and event["data"].get("agent") in agents]
    require(len(outer) == 1 and isinstance(outer[0].get("id"), str) and outer[0]["id"]
            and outer[0]["id"] not in calls, "Concurrent dispatches lack a distinct observed outer execute identity")
    return {"message_id": next(iter(messages)), "agent": next(iter(agents)), "outer_call_id": outer[0]["id"],
            "inner_call_ids": sorted(calls), "purpose_from_native_identity": False}


def assert_helper_accounting(value, require_refusals=False):
    """Account for the helper under its actual parent's one grant and reservation."""
    require(len(value["enrollments"]) == 1, "Helper accounting requires one exact learning enrollment")
    row = value["enrollments"][0]
    require(row["sends"] == row["request_limit"] == row["helper_sends"] == row["helper_request_limit"] == 2,
            "Controlled root/helper request counts differ from their reserved limits")
    related = lambda kind: [event["data"] for event in value["events"] if event["type"] == kind
                           and event["data"].get("issue_key") == row["issue_key"]]
    bound = related("helper-native-bound")
    require(len(bound) == 1 and bound[0].get("session_id") == row["helper_session_id"]
            and bound[0].get("parent_session_id") == row["session_id"] and bound[0].get("agent") == "reviewer"
            and bound[0].get("call_id") == "call_helper_" + row["issue_key"][:32]
            and isinstance(bound[0].get("message_id"), str) and bound[0]["message_id"],
            "Helper lacks its exact native parent/call/message binding")
    terminal = related("helper-native-terminal")
    require(len(terminal) == 1 and terminal[0].get("session_id") == row["helper_session_id"]
            and terminal[0].get("parent_session_id") == row["session_id"]
            and terminal[0].get("outcome") in ("succeeded", "failed", "interrupted")
            and terminal[0].get("helper_sends") == row["helper_sends"], "Helper terminal state is not independently audited")
    admitted = related("provider-admitted")
    require(len(admitted) == 4 and sorted(item["request_number"] for item in admitted) == [1, 2, 3, 4]
            and all(item["local_units"] == 1 for item in admitted), "Root/helper sends are not accounted exactly once")
    for kind, session in (("root", row["session_id"]), ("helper", row["helper_session_id"])):
        sends = [item for item in admitted if item.get("recipient_kind") == kind]
        require(len(sends) == 2 and all(item["session_id"] == session for item in sends),
                "Controlled provider requests lost their separate learning recipient")
    denied = [item for item in related("provider-attempt") if item.get("admitted") is False]
    for item in [*bound, *terminal, *admitted, *denied]:
        require(item.get("pool_id") == row["pool_key"] and item.get("admission_sha256") == row["binding_sha256"],
                "Helper audit is not bound to the same grant/reservation/pool")
    for kind, session, counter in (("root", row["session_id"], "denied_sends"),
                                   ("helper", row["helper_session_id"], "helper_denied_sends")):
        refusals = [item for item in denied if item.get("recipient_kind") == kind]
        require(len(refusals) == row[counter] and all(item["session_id"] == session for item in refusals)
                and (not require_refusals or len(refusals) > 0), "Additional root/helper requests did not remain separately refused")
    pools = [pool for pool in value["pools"] if pool["pool_key"] == row["pool_key"]]
    require(len(pools) == 1 and pools[0]["reserved"] == pools[0]["consumed"] == pools[0]["capacity"] == 4,
            "Root/helper requests escaped their one fully consumed reservation")
    return {"root_session_id": row["session_id"], "helper_session_id": row["helper_session_id"],
            "pool_id": row["pool_key"], "admission_sha256": row["binding_sha256"], "total_requests": 4,
            "helper_terminal_outcome": terminal[0]["outcome"], "root_refusals": row["denied_sends"],
            "helper_refusals": row["helper_denied_sends"]}


def assert_cancelled_helper_late_reply(value, native, messages, handbacks, cancelled, recovered, replayed):
    """A late producer response must not become a native result or release its reservation."""
    require(cancelled == recovered == replayed and cancelled.get("fenced") is True
            and cancelled.get("budget") == "uncertain" and cancelled.get("usage") is None
            and cancelled.get("execution") != "completed",
            "Late helper completion changed the cancelled receipt or its uncertain usage")
    assert_admissions(value, 4)
    accounting = assert_helper_accounting(value)
    row = value["enrollments"][0]
    require(row["enabled"] == 0 and row["revoked"] == 1,
            "Cancelled helper retained executable authority")
    require(native.get("id") == row["helper_session_id"] and native.get("parentID") == row["session_id"]
            and native.get("agent") == "reviewer" and native.get("outcome") == "interrupted"
            and native.get("time", {}).get("idle", 0) >= native.get("time", {}).get("busy", float("inf")),
            "Late helper reply changed its actual native interrupted outcome")
    require(isinstance(messages, list) and len(messages) < 200, "Cancelled helper native messages exceeded their bound")
    require(not any(message.get("type") == "assistant" and message.get("finish") == "stop"
                    and message.get("time", {}).get("completed") and not message.get("error") for message in messages)
            and not any("SCRIPTED_HELPER_RESULT" in str(part.get("text", "")) for message in messages
                        for part in message.get("content", []) if part.get("type") == "text"),
            "Native helper accepted a final response after cancellation")
    interrupted = [event for event in value["events"] if event["type"] == "native-event"
                   and event["data"].get("session_id") == row["helper_session_id"]
                   and event["data"].get("type") == "session.execution.interrupted"]
    late = [event for event in value["events"] if event["type"] == "provider-helper-returned"
            and event["data"].get("issue_key") == row["issue_key"]
            and event["data"].get("session_id") == row["helper_session_id"] and event["data"].get("stage") == "completed"]
    require(len(interrupted) == len(late) == 1 and interrupted[0]["sequence"] < late[0]["sequence"],
            "Late producer reply was not observed after actual native interruption")
    require(not any(event["sequence"] > interrupted[0]["sequence"] and event["type"] == "native-event"
                    and event["data"].get("session_id") == row["helper_session_id"]
                    and event["data"].get("type") in ("session.execution.started", "session.execution.succeeded")
                    for event in value["events"]), "Late helper reply started or completed another native execution")
    require(len(handbacks) == 1 and handbacks[0].get("session_id") == row["session_id"]
            and handbacks[0].get("child_session_id") == row["helper_session_id"] and handbacks[0].get("state") == "cancelled",
            "Late helper reply produced a completed or unbound handback")
    return {"native_outcome": native["outcome"], "interruption_sequence": interrupted[0]["sequence"],
            "late_provider_return_sequence": late[0]["sequence"], "accepted_final_responses": 0,
            "cancellation_handback": handbacks[0], "accounting": accounting}


def assert_no_engineering_input(observed, engineering):
    """Inspect the complete native inbox census, including synthetic handbacks."""
    for event in observed:
        data = event.get("data", {})
        if event.get("type") == "prompt":
            require(data.get("sessionID") not in engineering, "Learning admitted a prompt into engineering")
        if event.get("type") in ("tool-before", "tool-after", "model-request"):
            require(data.get("sessionID") not in engineering, "Learning introduced a model or tool observation into engineering")
        if event.get("type") == "provider-request":
            require(data.get("headers", {}).get("x-opencode-session-id") not in engineering,
                    "Learning introduced a provider request into engineering")
        if event.get("type") != "native-event":
            continue
        require(data.get("type") != "session.synthetic", "Unexpected direct synthetic event")
        if data.get("type") in ("session.inbox.enqueued", "session.inbox.delivered"):
            require(data.get("data", {}).get("sessionID") not in engineering,
                    "Learning injected an input or synthetic handback into engineering")


def engineering_foundation(host, learning, ledger, sessions):
    """Bounded known-Session oracle; this is not an agent transcript collector."""
    result = {}
    for session in sorted(sessions):
        messages = request(host, "GET", "/api/session/" + session + "/message?order=asc&limit=200")
        require(isinstance(messages, list) and len(messages) < 200, "Engineering conversation census exceeded its bound")
        records = snapshot(learning, ledger, session)["ledger"]
        result[session] = {"messages": len(messages), "messages_sha256": hashlib.sha256(encoded(messages).encode()).hexdigest(),
                           "records": len(records), "records_sha256": hashlib.sha256(encoded(records).encode()).hexdigest()}
    return result


def assert_population(items, expected_originals, engineering, excluded):
    keys = [item["key"] for item in items]
    require(len(keys) == len(set(keys)), "Selected population repeated a member")
    sessions = {item["source"].get("session_id") for item in items}
    require(engineering.issubset(sessions), "Selected population omitted a participating engineering Session")
    require(not sessions.intersection(excluded), "Selected population included learning or unknown-purpose evidence")
    actual = {item["source"]["id"] for item in items}
    require(expected_originals.issubset(actual), "Selected population omitted legitimate engineering-child originals")


def settled_dispatches(learning, identities, seconds=20):
    """Wait for the asynchronous existing learning worker without model polling."""
    def read():
        with closing(sqlite3.connect(learning.as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
            db.execute("PRAGMA query_only=ON")
            result = [json.loads(row[0]) for row in db.execute("SELECT data_json FROM learning_dispatch_bindings LIMIT 65")]
            require(len(result) <= 64, "Dispatch fixture census exceeded bound")
            selected = [row for row in result if row["dispatch_id"] in identities]
            require(not any(row["state"] == "uncertain" for row in selected),
                    "Native dispatch became uncertain: " + encoded(selected))
            return selected
    try:
        return until(read, lambda rows: len(rows) == len(identities) and all(row["state"] == "settled" for row in rows),
                     "owned dispatch settlement", seconds=seconds)
    except RuntimeError as error:
        raise RuntimeError(str(error) + ": " + encoded(read())) from error


class ComposedCase(Case):
    """Reuse the existing authority/consumer with actual registered source rows."""
    def __init__(self, args, root, output):
        self.args, self.root, self.output, self.name = args, root, output, "isolated-learning"
        self.project = root / "project"
        self.project.mkdir()
        self.env = isolated_environment(root)
        for name in ("LOOM_QUESTION_FIXTURE", "LOOM_EXECUTION_FIXTURE", "LOOM_ISOLATED_LEARNING_FIXTURE"):
            self.env[name] = str(root)
        if args.disable_filewatcher:
            self.env["OPENCODE_FILEWATCHER_DISABLE"] = "1"
        self.policy = {"enabled": True, "source_enabled": True, "composed_learning": True,
                       "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
                       "capacity": 4, "preparation_source": "retrospective", "duplicate_source_probe": True, "helper_enabled": True,
                       "account": "local-fixture-account", "mode": "complete", "method": method(args.repository),
                       "interpretation_mode": "recommendations"}
        config = {"plugins": ["*", str(args.plugin), str(args.repository / "tests/question-host"),
                              str(args.repository / "tests/evaluator-execution-host")],
                  "agents": {agent: {"description": "Controlled native engineering and learning qualification",
                      "mode": mode, "system": "Execute only the local scripted qualification job.",
                      "model": "question-fixture/reader", "permissions": [{"action": "*", "resource": "*", "effect": "allow"}]}
                      for agent, mode in (("general", "primary"), ("evaluator", "all"), ("reviewer", "all"))},
                  "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False,
                  "tool_output": {"max_bytes": 524288}, "experimental": {"subagent_depth": 2}}
        config["agents"]["reviewer"]["model"] = PROVIDER + "/audit"
        configuration = Path(self.env["OPENCODE_CONFIG_DIR"]) / "opencode.json"
        configuration.write_text(encoded(config))
        self.policy["configuration_sha256"] = sha(configuration)
        self.save_policy()
        (self.project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 250}\n")
        (self.project / "evidence-a.txt").write_text("Controlled engineering original A.\n")
        (self.project / "evidence-b.txt").write_text("Controlled engineering original B.\n")
        (root / "jobs.json").write_text("{}")
        subprocess.run(["git", "init", "-q", str(self.project)], check=True, env=self.env, timeout=10)
        self.host, self.restart_count = None, 0
        self.boot()
        self.host.wait_roster("/api/plugin", "composed-plugins", lambda rows: any(
            row.get("id") == "loom.question.fixture" and row.get("state", {}).get("status") == "active" for row in rows))

    def save_policy(self):
        (self.root / "policy.json").write_text(encoded(self.policy))

    def snapshot(self):
        """Copy the real store pair while stopped, before any learning recipient exists."""
        self.close()
        source = json.loads((self.root / "native-subject.json").read_text())
        backup = self.root / "before-effect"
        backup.mkdir()
        for name, field in (("ledger.sqlite", "ledger_path"), ("learning.sqlite", "learning_path")):
            with closing(sqlite3.connect(source[field])) as original, closing(sqlite3.connect(backup / name)) as copy:
                original.backup(copy)
        self.boot()

    def restore(self):
        """Leave native history and the external authority intact across the paired rollback."""
        self.close()
        target = json.loads((self.root / "native-subject.json").read_text())
        for name, field in (("ledger.sqlite", "ledger_path"), ("learning.sqlite", "learning_path")):
            with closing(sqlite3.connect(self.root / "before-effect" / name)) as original, closing(sqlite3.connect(target[field])) as copy:
                original.backup(copy)
        self.boot()


def assert_native_source_permission(receipt, session, sources, allowed):
    """An actual native assertion result, not the optional evaluate hook, decides access."""
    require(receipt.get("status") == (200 if allowed else 403)
            and receipt.get("body", {}).get("allowed") is allowed,
            "Native source assertion returned an unexpected permission outcome")
    event = receipt.get("event", {})
    data = event.get("data", {})
    require(event.get("type") == "increment-native-permission"
            and data.get("actor") == {"session_id": session, "agent": "general"}
            and sorted(data.get("source_sessions", [])) == sorted(sources)
            and data.get("allowed") is allowed
            and all("loom:evidence:discover:session:" + source in data.get("resources", []) for source in sources),
            "Native source assertion lost its exact actor, sources or authority receipt")


def assert_native_source_blocked(owner_state):
    opportunity = owner_state.get("opportunity") or {}
    require(opportunity.get("state") == "blocked" and opportunity.get("reason") == "native-authorization-unavailable",
            "Denied native source is not reported as an authorization block")


def native_source_permission(case, session, sources, allowed):
    """Use the same private, pinned native assertion bridge as the packed owner."""
    endpoint = json.loads((case.root / "increment-permissions.json").read_text())
    url = urlsplit(endpoint["url"])
    require(url.scheme == "http" and url.hostname == "127.0.0.1" and url.path == "/authorize",
            "Private native source permission bridge unavailable")
    offset = len(inventory(case.root)["events"])
    query = Request(endpoint["url"], data=encoded({"session_id": session, "source_sessions": sources}).encode(),
                    headers={"Content-Type": "application/json", "Authorization": "Bearer " + endpoint["token"]}, method="POST")
    try:
        with urlopen(query, timeout=10) as response:
            receipt = {"status": response.status, "body": json.load(response)}
    except HTTPError as error:
        receipt = {"status": error.code, "body": json.load(error)}
    observed = [event for event in inventory(case.root)["events"][offset:]
                if event["type"] == "increment-native-permission"
                and event["data"].get("actor", {}).get("session_id") == session
                and sorted(event["data"].get("source_sessions", [])) == sorted(sources)]
    require(len(observed) == 1, "Native source assertion lacks one exact authority receipt")
    receipt["event"] = observed[0]
    assert_native_source_permission(receipt, session, sources, allowed)
    return receipt


def frozen_increment_recovery(case, scenario, learning, ledger, check):
    """Retain the actual frozen checkpoint and final owner state even on failure."""
    evidence = {"status": "RUNNING"}
    try:
        _frozen_increment_recovery(case, scenario, learning, ledger, check, evidence)
        evidence["status"] = "PASS"
    except Exception as error:
        evidence.update(status="FAIL", error=f"{type(error).__name__}: {error}")
        raise
    finally:
        if (case.root / "native-increment.json").exists():
            try:
                evidence["final_owner_state"] = case.driver("increment-inspect")
            except Exception as error:
                evidence["final_owner_state_error"] = f"{type(error).__name__}: {error}"
        path = case.output / "frozen-increment-recovery.json"
        path.write_text(json.dumps(evidence, indent=2) + "\n")
        path.chmod(0o600)


def _frozen_increment_recovery(case, scenario, learning, ledger, check, evidence):
    """Actual native grants and scheduler recovery around a real interrupted owner checkpoint."""
    root = case.root
    session = scenario.create()
    scenario.invoke(session, "record", {"operation": "add", "session_only": True, "kind": "claim",
        "statement": "Independent retry qualification: retain the original child concern."})

    def dispatch(statement, child=None, kind="result"):
        job = scenario.add(code="return await tools.loom.record(" + encoded({"operation": "add", "session_only": True,
            "kind": kind, "statement": statement}) + ");")
        offset = event_count(root)
        result = scenario.invoke(session, "dispatch", {"agent": "evaluator", "description": "Owned retry qualification",
            "prompt": "LOOM_HARNESS_JOB:" + job, **({"session_id": child} if child else {})})
        wait_for(root, lambda event: event["type"] == "native-event" and event["data"].get("type") == "session.execution.succeeded"
                 and event["data"].get("data", {}).get("sessionID") == result["child_session_id"], offset=offset)
        idle(case.host, [session, result["child_session_id"]])
        return result

    selected = dispatch("Original selected child concern must survive the retry", kind="concern")
    evidence.update(session_id=session, selected_dispatch=selected)
    settled_dispatches(learning, {selected["dispatch_id"]})
    before = settled(learning, ledger, session)
    # The existing worker loads this supported coalesce policy on the next idle.
    # All later fixture work stays below that first-opportunity window.
    config = case.project / ".loom.yaml"
    config.write_text("instructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 60000}\n")
    scenario.begin(session, "")
    idle(case.host, [session])
    settled(learning, ledger, session, generation=before["opportunity"]["generation"] + 1)
    source = {"actor": {"session_id": session, "agent": "general"}, "ledger_path": str(ledger), "learning_path": str(learning),
              "source_sessions": [selected["child_session_id"]]}
    (root / "native-increment.json").write_text(encoded(source))
    (root / "native-increment.json").chmod(0o600)
    scenario.invoke(session, "record", {"operation": "add", "session_only": True, "kind": "result",
        "statement": "A new increment starts after the retained child concern."})
    interrupted = case.driver("increment-freeze")
    evidence["interrupted"] = interrupted
    frozen, subject = interrupted["frozen"], interrupted["subject"]
    require(interrupted["member_checkpoint_count"] > 0 and frozen["published_state"] == "pending",
            "Controlled cancellation did not follow an actual member checkpoint")
    later = dispatch("Later unrelated child has a real native source denial")
    reused = dispatch("Selected child continuation is beyond the frozen cutoff", selected["child_session_id"])
    evidence.update(later_dispatch=later, reused_dispatch=reused)
    source["source_sessions"].append(later["child_session_id"])
    (root / "native-increment.json").write_text(encoded(source))

    def discovery(child):
        return "loom:evidence:discover:session:" + child

    def deny(children):
        permissions = [{"action": "*", "resource": "*", "effect": "allow"}] + [
            {"action": "read", "resource": discovery(child), "effect": "deny"} for child in children]
        request(case.host, "PATCH", "/api/session/" + session, {"permissions": permissions})
        require(request(case.host, "GET", "/api/session/" + session)["permissions"] == permissions,
                "Native source-denial policy was not installed")

    deny([selected["child_session_id"], later["child_session_id"]])
    # Native hard-deny rules can reject before permission.evaluate. Require the
    # actual permission.assert rejection and the worker's unchanged frozen state.
    evidence["selected_source_revoked"] = native_source_permission(case, session, [selected["child_session_id"]], False)
    config.write_text("instructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 250}\n")
    case.restart()
    scenario.host = case.host
    denied = until(lambda: case.driver("increment-inspect"), lambda value: (value["opportunity"] or {}).get("state") == "blocked",
                   "selected-source denied recovery remains pending")
    evidence["denied_owner_state"] = denied
    assert_native_source_blocked(denied)
    require(denied["frozen"] == frozen and denied["subject"] == subject,
            "Selected-source denial changed or committed the frozen increment")
    settled_dispatches(learning, {later["dispatch_id"], reused["dispatch_id"]})
    deny([later["child_session_id"]])
    evidence["selected_source_restored"] = native_source_permission(case, session, [selected["child_session_id"]], True)
    evidence["later_source_still_denied"] = native_source_permission(case, session, [later["child_session_id"]], False)
    retry_offset = len(inventory(root)["events"])
    scenario.begin(session, "")
    idle(case.host, [session])
    recovered = until(lambda: case.driver("increment-inspect"), lambda value:
        value["head"] and value["head"]["id"] == frozen["id"] and value["head"]["published_state"] == "complete",
        "frozen increment recovers despite later unrelated denied participation")
    evidence["recovered_owner_state"] = recovered
    require(recovered["frozen"] == {**frozen, "published_state": "complete"} and recovered["subject"] == subject,
            "Installed recovery widened the selected evidence or changed its subject")
    policies = [event["data"] for event in inventory(root)["events"][retry_offset:] if event["type"] == "increment-native-policy"]
    require(any(event["effect"] == "allow" and discovery(selected["child_session_id"]) in event["resources"]
                and discovery(later["child_session_id"]) not in event["resources"] for event in policies),
            "Frozen recovery did not use the actual native selected-source grant")
    evidence["recovery_native_policy_receipts"] = policies
    generation = (recovered["opportunity"] or {}).get("generation", 0)
    scenario.begin(session, "")
    idle(case.host, [session])
    after = until(lambda: case.driver("increment-inspect"), lambda value:
        (value["opportunity"] or {}).get("state") == "blocked" and value["opportunity"]["generation"] > generation,
        "fresh work remains denied by the actual later-source policy")
    evidence["later_source_denied_after_retry"] = native_source_permission(case, session, [later["child_session_id"]], False)
    evidence["fresh_denied_owner_state"] = after
    assert_native_source_blocked(after)
    require(after["head"]["id"] == frozen["id"] and after["head"]["published_state"] == "complete",
            "Later denied work replaced the successfully recovered checkpoint")
    check("installed-frozen-increment-recovery-uses-saved-participation-and-current-native-grants",
          session_id=session, selected_child=selected["child_session_id"], later_denied_child=later["child_session_id"],
          selected_dispatch_id=selected["dispatch_id"], later_dispatch_id=later["dispatch_id"], reused_dispatch_id=reused["dispatch_id"],
          frozen_batch_id=frozen["id"], subject_sha256=subject["sha256"], member_checkpoints=interrupted["member_checkpoint_count"],
          native_revocation_blocked=True, native_recovery_allowed=True, later_native_denial_preserved=True)


def cancelled_helper_recovery(args, root, output, check):
    """Cancel a real held helper; late release/restart must not create another send."""
    root.mkdir(mode=0o700)
    output.mkdir(mode=0o700)
    case = None
    evidence = {"status": "RUNNING"}
    with audit_session(root) as audit:
        try:
            case = ComposedCase(args, root, output)
            # This distinct subject tests cancellation, not S5 publication. Its
            # real evidence does not contain the main journey's scripted claims.
            case.policy["interpretation_mode"] = False
            case.save_policy()
            scenario = ReviewScenario(case.host, root)
            parent = scenario.create()
            scenario.invoke(parent, "record", {"operation": "add", "session_only": True, "kind": "claim",
                "statement": "Cancellation qualification: original engineering work remains outside the learning conversation."})
            job = scenario.add(code="return await tools.loom.record(" + encoded({"operation": "add", "session_only": True,
                "kind": "concern", "statement": "A participating engineering child has unfinished verification."}) + ");")
            offset = event_count(root)
            child = scenario.invoke(parent, "dispatch", {"agent": "evaluator", "description": "Cancellation engineering child",
                "prompt": "LOOM_HARNESS_JOB:" + job})
            wait_for(root, lambda event: event["type"] == "native-event" and event["data"].get("type") == "session.execution.succeeded"
                     and event["data"].get("data", {}).get("sessionID") == child["child_session_id"], offset=offset)
            engineering = {parent, child["child_session_id"]}
            idle(case.host, list(engineering))
            learning = next(Path(case.env["XDG_STATE_HOME"]).rglob("learning.sqlite"))
            ledger = next(Path(case.env["XDG_STATE_HOME"]).rglob("ledger.sqlite"))
            settled_dispatches(learning, {child["dispatch_id"]})
            for session in engineering:
                settled(learning, ledger, session)
            subject = scenario.invoke(parent, "review", {"operation": "establish-subject", "target": {"kind": "session", "id": parent},
                "question": "Inspect the exact engineering subject before the controlled learning cancellation."})
            preview = scenario.invoke(parent, "history", {**subject["preview"], "limit": 50})
            frozen = scenario.invoke(parent, "review", preview["freeze"])
            (root / "native-subject.json").write_text(encoded({"actor": {"session_id": parent, "agent": "general"},
                "ledger_path": str(ledger), "learning_path": str(learning), "contributors": frozen["manifest"]["contributors"],
                "population_id": frozen["population_id"], "population_sha256": frozen["manifest_sha256"]}))
            case.driver("init")
            idle(case.host, list(engineering))
            before = engineering_foundation(case.host, learning, ledger, engineering)
            start = event_count(root)
            execution = case.driver("execute")
            observed = until(lambda: inventory(root), lambda value: any(event["type"] == "provider-helper-held" for event in value["events"]),
                             "helper admitted its held second request before cancellation")
            entry = observed["enrollments"][0]
            learning_id, helper = entry["session_id"], entry["helper_session_id"]
            require(execution["receipt"]["budget"] == "uncertain" and isinstance(helper, str),
                    "Cancellation probe did not retain live helper work")
            cancelled = case.driver("cancel")
            evidence["cancelled_receipt"] = cancelled["receipt"]
            require(cancelled["receipt"]["fenced"] and cancelled["receipt"]["budget"] == "uncertain"
                    and cancelled["receipt"]["usage"] is None, "Cancellation released possibly consumed helper resources")
            terminal = until(lambda: request(case.host, "GET", "/api/session/" + helper),
                lambda value: value.get("outcome") in ("interrupted", "failed") and value.get("time", {}).get("idle", 0)
                    >= value.get("time", {}).get("busy", float("inf")), "actual native helper interruption")
            evidence["native_helper_before_late_reply"] = terminal
            until(lambda: inventory(root), lambda value: any(event["type"] == "native-event"
                and event["data"].get("session_id") == helper and event["data"].get("type") == "session.execution.interrupted"
                for event in value["events"]), "native interruption audit before releasing the late helper reply")
            (root / ("release-helper-" + helper)).write_text("late release after native cancellation")
            until(lambda: inventory(root), lambda value: any(event["type"] == "provider-helper-returned"
                and event["data"].get("session_id") == helper and event["data"].get("stage") == "completed"
                for event in value["events"]), "actual late helper producer reply after native interruption")
            idle(case.host, [learning_id, helper])
            case.restart()
            scenario.host = case.host
            recovered, replayed = case.driver("recover"), case.driver("execute")
            current = inventory(root)
            native = request(case.host, "GET", "/api/session/" + helper)
            messages = request(case.host, "GET", "/api/session/" + helper + "/message?order=asc&limit=200")
            handbacks = native_handbacks(events(root, after=start), {helper: learning_id})
            evidence.update(recovered_receipt=recovered["receipt"], replayed_receipt=replayed["receipt"],
                            native_helper_after_restart=native, native_helper_messages=messages, native_handbacks=handbacks)
            discarded = assert_cancelled_helper_late_reply(current, native, messages, handbacks,
                cancelled["receipt"], recovered["receipt"], replayed["receipt"])
            evidence["late_reply_discarded"] = discarded
            prior = current["enrollments"][0]
            for session, suffix in ((learning_id, "root"), (helper, "helper")):
                request(case.host, "POST", "/api/session/" + session + "/prompt", {"id": "msg_cancelled_extra_" + suffix,
                    "text": "Controlled refusal after cancelled helper restart", "resume": True})
            current = until(lambda: inventory(root), lambda value:
                value["enrollments"][0]["denied_sends"] > prior["denied_sends"]
                and value["enrollments"][0]["helper_denied_sends"] > prior["helper_denied_sends"],
                "cancelled root and helper extra sends refused")
            idle(case.host, [learning_id, helper])
            assert_admissions(current, 4)
            accounting = assert_helper_accounting(current, require_refusals=True)
            assert_no_engineering_input(events(root, after=start), engineering)
            require(engineering_foundation(case.host, learning, ledger, engineering) == before,
                    "Cancelled learning changed the engineering conversation or original ledger")
            for session in (learning_id, helper):
                require(not snapshot(learning, ledger, session)["batches"], "Cancelled learning recursively entered engineering processing")
            check("cancelled-helper-late-release-and-restart-preserve-isolation-and-reservation",
                  population_id=frozen["population_id"], population_sha256=frozen["manifest_sha256"],
                  cancelled_receipt=cancelled["receipt"], recovered_receipt=recovered["receipt"],
                  actual_helper_outcome=terminal["outcome"], accounting=accounting,
                  late_reply_discarded=discarded,
                  token_usage="Uncertain after interruption; no completed helper usage invented",
                  interpretation="Raw controlled response; no S5 publication in this cancellation profile")
            evidence["status"] = "PASS"
        except Exception as error:
            evidence.update(status="FAIL", error=f"{type(error).__name__}: {error}")
            raise
        finally:
            if case:
                journal = output / "authority-journal.json"
                journal.write_text(json.dumps(inventory(root), indent=2) + "\n")
                journal.chmod(0o600)
                evidence["authority_journal_sha256"] = sha(journal)
                case.close()
            captured = audit.finalize(output / "audit.ndjson")
            evidence.update({"audit_sha256": captured.sha256, "audit_bytes": captured.byte_count, "audit_receipts": len(captured.events)})
            path = output / "cancellation-recovery.json"
            path.write_text(json.dumps(evidence, indent=2) + "\n")
            path.chmod(0o600)
    return evidence


def run(args):
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    args.repository, args.plugin, args.opencode, args.bun = repo, args.plugin.resolve(), args.opencode.resolve(), args.bun.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    report = {"format": "loom-installed-isolated-learning/v1", "status": "UNPROVEN", "checks": [],
              "genuine_reasoning": "UNPROVEN", "production_inference": "disabled", "limitations": [
                  "Controlled local provider responses qualify native integration mechanics only.",
                  "The fixture authority controls only these disposable sources and local providers; real account, transfer and spending authority remain unqualified.",
                  "Participating dispatches establish selected evidence ranges, not independent objectives or inferred goal equivalence.",
                  "Raw native historical/off-route children remain unknown; an agent name or prompt label grants no purpose."]}
    started, initial_usage = time.monotonic(), resource.getrusage(resource.RUSAGE_CHILDREN)
    case = None
    try:
        report["source_head"] = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        require(report["source_head"] == args.expect_head, "Installed qualification differs from expected candidate")
        dirty = subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip()
        require(not dirty or args.allow_dirty_development, "Installed qualification requires a clean exact candidate")
        if dirty:
            report["qualification"] = "DEVELOPMENT ONLY: dirty source tree; not final candidate evidence"
            report["dirty_source"] = dirty
        report["candidate"] = installed_plugin_inventory(args.artifact.resolve(), args.plugin, args.expect_plugin_version, SDK_VERSION)
        runtime = [repo / "server.ts", *[path for path in (repo / "src").rglob("*") if path.is_file()]]
        require(all((args.plugin / path.relative_to(repo)).is_file() and sha(path) == sha(args.plugin / path.relative_to(repo))
                    for path in runtime), "Installed runtime differs from candidate")
        report["runtime_files_checked"] = len(runtime)
        inputs = ["tests/installed_isolated_learning.py", "tests/installed_incremental_learning.py", "tests/installed_learning_purpose.py",
                  "tests/installed_evaluator_execution.py", "tests/installed_evaluator_interpretations.py", "tests/installed_native_review.py",
                  "tests/native_review_oracle.py", "tests/installed_questions.py", "tests/installed_host_smoke.py", "tests/installed_instruction_variants.py",
                  "tests/question-host/server.ts", "tests/question-host/provider.mjs", "tests/question-host/review-script.ts", "package.json", "bun.lock", ".bun-version"]
        inputs += [str(path.relative_to(repo)) for path in sorted((repo / "tests/evaluator-execution-host").glob("*.ts"))]
        inputs.append("tests/evaluator-execution-host/provider.mjs")
        report["input_sha256"] = {name: sha(repo / name) for name in inputs}

        def check(name, **evidence):
            report["checks"].append({"name": name, "status": "PASS", **evidence})
            print("PASS " + name, flush=True)

        with tempfile.TemporaryDirectory(prefix="loom-isolated-learning-") as temporary:
            root = Path(temporary).resolve()
            env = isolated_environment(root)
            version = subprocess.check_output([str(args.opencode), "--version"], text=True, env=env, timeout=15).strip()
            verify_host_version(version)
            report["host"] = {"version": version, "sha256": sha(args.opencode)}
            report["filewatcher"] = "disabled; watcher behavior unqualified" if args.disable_filewatcher else "normal native configuration"
            with audit_session(root) as audit:
                try:
                    case = ComposedCase(args, root, output)
                    scenario = ReviewScenario(case.host, root)
                    parent = scenario.create()
                    learning_paths = list(Path(case.env["XDG_STATE_HOME"]).rglob("learning.sqlite"))
                    ledger_paths = list(Path(case.env["XDG_STATE_HOME"]).rglob("ledger.sqlite"))
                    require(len(learning_paths) == len(ledger_paths) == 1, "Expected one native source/store pair")
                    learning, ledger = learning_paths[0], ledger_paths[0]
                    original = scenario.invoke(parent, "record", {"operation": "add", "session_only": True, "kind": "claim",
                        "statement": "Intent: repair a synthetic network widget; preserve failed verification and the correction."})
                    first = settled(learning, ledger, parent)
                    require(first["actions"] == first["plans"] == first["objectives"] == 0, "Ordinary work fabricated an authored goal")

                    def record_code(statement):
                        return "await tools.loom.record(" + encoded({"operation": "add", "session_only": True, "kind": "result", "statement": statement}) + ");"

                    def dispatch_input(job, child=None):
                        return {"agent": "evaluator", "description": "Identical native agent and label", "prompt": "LOOM_HARNESS_JOB:" + job,
                                **({"session_id": child} if child else {})}

                    grandchild_job = scenario.add(code=record_code("Synthetic grandchild verification: pass"))
                    child_jobs = [
                        scenario.add(code=record_code("Synthetic attempt 0 verification: fail")
                            + "return await tools.loom.dispatch(" + encoded(dispatch_input(grandchild_job)) + ");", hold="after"),
                        scenario.add(code=record_code("Synthetic attempt 1 verification: pass"), hold="after"),
                    ]
                    concurrent_start = event_count(root)
                    scenario.begin(parent, "return await Promise.all(" + encoded([dispatch_input(job) for job in child_jobs])
                                   + ".map(input=>tools.loom.dispatch(input)));")
                    for job in child_jobs:
                        wait_for(root, lambda event, job=job: event["type"] == "provider-held" and event["data"].get("job") == job,
                                 offset=concurrent_start)
                    dispatches = owned_dispatches(events(root, after=concurrent_start), parent)
                    require(len(dispatches) == 2 and len({row["child_session_id"] for row in dispatches}) == 2,
                            "Concurrent owned dispatches did not produce two exact children")
                    concurrent_identity = assert_concurrent_dispatch_identity(
                        events(root, after=concurrent_start), dispatches, parent)
                    for job in reversed(child_jobs):
                        scenario.release(job)
                    children = {row["child_session_id"] for row in dispatches}
                    for child in children:
                        wait_for(root, lambda event, child=child: event["type"] == "native-event"
                            and event["data"].get("type") == "session.execution.succeeded"
                            and event["data"].get("data", {}).get("sessionID") == child, offset=concurrent_start)
                    grandchildren = [row for row in owned_dispatches(events(root, after=concurrent_start)) if row["parent_session_id"] in children]
                    require(len(grandchildren) == 1, "Engineering grandchild was not dispatched through the owned route")
                    grandchild = grandchildren[0]["child_session_id"]
                    idle(case.host, [parent, *children, grandchild])
                    engineering = {parent, *children, grandchild}
                    for row in [*dispatches, *grandchildren]:
                        native = request(case.host, "GET", "/api/session/" + row["child_session_id"])
                        require(native.get("parentID") == row["parent_session_id"] and native.get("agent") == "evaluator",
                                "Owned dispatch differs from actual native parent/agent")
                    check("concurrent-owned-engineering-children-and-grandchild", dispatches=[*dispatches, *grandchildren],
                          native_identity=concurrent_identity, purpose_from_labels=False)
                    settled_dispatches(learning, {row["dispatch_id"] for row in [*dispatches, *grandchildren]})

                    reused = dispatches[0]["child_session_id"]
                    reused_start = event_count(root)
                    value = scenario.invoke(parent, "dispatch", dispatch_input(scenario.add(
                        code=record_code("Reused engineering child: distinct later dispatch verification")), reused))
                    require(value["child_session_id"] == reused and value["dispatch_id"] not in {row["dispatch_id"] for row in dispatches},
                            "Reused child lost its separate dispatch identity")
                    wait_for(root, lambda event: event["type"] == "native-event" and event["data"].get("type") == "session.execution.succeeded"
                             and event["data"].get("data", {}).get("sessionID") == reused, offset=reused_start)
                    idle(case.host, [parent, reused])
                    settled_dispatches(learning, {value["dispatch_id"]})
                    check("reused-engineering-child-preserves-dispatches", child_session_id=reused, dispatch_id=value["dispatch_id"])

                    unknown = scenario.dispatch(parent, scenario.add(code=record_code("UNKNOWN_OFF_ROUTE_ORIGINAL_MUST_NOT_ENTER")),
                                                "Engineering task label cannot establish purpose", agent="evaluator")
                    unknown_id = unknown["child_session_id"]
                    blocked(learning, ledger, unknown_id)
                    states = {session: settled(learning, ledger, session) for session in engineering}
                    authored = {row["record"]["id"] for state in states.values() for row in state["ledger"]
                                if row["record"].get("kind") in ("claim", "result")}
                    require(original["id"] in authored and len(authored) >= 5, "Native engineering authored originals are absent")
                    for session in engineering - {parent}:
                        require(any(ref.get("session_id") == session for ref in member_sources(states[session])),
                                "Eligible engineering child did not enter automatic incremental learning")
                    check("engineering-child-increments-positive-and-off-route-unknown", engineering_sessions=sorted(engineering),
                          unknown_session_id=unknown_id, authored_originals=sorted(authored), actions=0, plans=0, objectives=0)

                    stable = {session: checkpoint_identity(settled(learning, ledger, session)) for session in engineering}
                    for _ in range(3):
                        job, offset = scenario.begin(parent, "")
                        idle(case.host, [parent])
                        assert_idle_driver(events(root, after=offset), {"session_id": parent, "job": job})
                        require(checkpoint_identity(settled(learning, ledger, parent)) == stable[parent],
                                "Idle without new eligible evidence processed another increment")
                    require(all(checkpoint_identity(settled(learning, ledger, session)) == stable[session] for session in engineering),
                            "Repeated idle changed participating Session checkpoints")
                    check("repeated-idle-preserves-participant-checkpoints", idle_opportunities=3,
                          participant_checkpoints=stable, new_learning_requests=0)

                    established = scenario.invoke(parent, "review", {"operation": "establish-subject", "target": {"kind": "session", "id": parent},
                        "question": "Inspect this complete selected engineering trajectory including its participating child dispatches."})
                    preview = scenario.invoke(parent, "history", {**established["preview"], "limit": 50})
                    require(preview.get("freeze"), "Participating engineering evidence cannot be frozen")
                    frozen = scenario.invoke(parent, "review", preview["freeze"])
                    items, page = [], frozen
                    while True:
                        items.extend(page["items"])
                        if not page["navigation"]["next"]:
                            break
                        page = scenario.invoke(parent, "history", page["navigation"]["next"])
                    require(len(items) == frozen["member_count"], "Frozen population pagination is incomplete")
                    assert_population(items, authored, engineering, {unknown_id})
                    require(frozen["manifest"]["coverage"].get("objective_count") is None,
                            "Participating Sessions were silently counted as independent objectives")
                    source_calls = scenario.command(parent, "for(const query of " + encoded([item["inspect"] for item in items])
                                                    + ")await tools.loom.history(query);return 'complete';")
                    originals = [result_value(event) for event in source_calls if event["type"] == "tool-after"
                                 and event["data"].get("tool") in ("loom.history", "loom_history")]
                    require(len(originals) == len(items), "Authorized original readback omitted selected members")
                    for item, source in zip(items, originals):
                        require(source.get("status") == "available" and source.get("source") == item["source"]
                                and hashlib.sha256(encoded(source.get("value")).encode()).hexdigest() == item["source"]["sha256"],
                                "Authorized source reader changed or truncated an exact original")
                    check("complete-authorized-multisession-population-and-originals", population_id=frozen["population_id"],
                          manifest_sha256=frozen["manifest_sha256"], member_count=len(items), contributors=sorted(engineering),
                          selected_sources=[item["source"] for item in items])

                    later = scenario.invoke(parent, "record", {"operation": "add", "session_only": True, "kind": "result",
                        "statement": "LATER_HISTORY_MUST_NOT_ENTER_FROZEN_EVALUATION"})
                    late_start = event_count(root)
                    late = scenario.invoke(parent, "dispatch", dispatch_input(scenario.add(code=record_code("LATER_CHILD_MUST_NOT_ENTER_FROZEN_EVALUATION"))))
                    wait_for(root, lambda event: event["type"] == "native-event" and event["data"].get("type") == "session.execution.succeeded"
                             and event["data"].get("data", {}).get("sessionID") == late["child_session_id"], offset=late_start)
                    idle(case.host, [parent, late["child_session_id"]])
                    settled_dispatches(learning, {late["dispatch_id"]})
                    later_page = scenario.invoke(parent, "history", {"operation": "population", "population_id": frozen["population_id"],
                        "manifest_sha256": frozen["manifest_sha256"], "limit": 50})
                    require(later_page["manifest_sha256"] == frozen["manifest_sha256"] and later_page["member_count"] == len(items)
                            and not any(item["source"]["id"] == later["id"] or item["source"].get("session_id") == late["child_session_id"]
                                        for item in later_page["items"]), "Later work contaminated an existing subject")
                    engineering.add(late["child_session_id"])
                    check("late-children-and-appends-preserve-frozen-subject", later_record_id=later["id"],
                          later_child_session_id=late["child_session_id"], original_manifest_sha256=frozen["manifest_sha256"])

                    (root / "native-subject.json").write_text(encoded({"actor": {"session_id": parent, "agent": "general"},
                        "ledger_path": str(ledger), "learning_path": str(learning), "contributors": frozen["manifest"]["contributors"],
                        "population_id": frozen["population_id"], "population_sha256": frozen["manifest_sha256"]}))
                    prepared = case.driver("init")
                    idle(case.host, list(engineering | {unknown_id}))
                    case.snapshot()
                    scenario.host = case.host
                    foundation = engineering_foundation(case.host, learning, ledger, engineering | {unknown_id})
                    case.policy["lose_ack"] = True
                    case.save_policy()
                    learning_start = event_count(root)
                    execution = case.driver("execute", success=False)
                    require("lost acknowledgement" in execution["error"], "Composed lost ACK did not cross real native admission")
                    enrollment = inventory(root)["enrollments"]
                    require(len(enrollment) == 1, "Restricted learning created duplicate execution enrollments")
                    learning_id = enrollment[0]["session_id"]
                    learning_native = request(case.host, "GET", "/api/session/" + learning_id)
                    require(learning_native.get("parentID") is None and learning_native.get("agent") == "evaluator"
                            and learning_id not in engineering, "Learning recipient is not a separate same-agent standalone root")
                    held = until(lambda: inventory(root), lambda value: any(event["type"] == "provider-helper-held" for event in value["events"]),
                                 "learning helper reached its reserved held request")
                    uncertain = case.driver("inspect")["snapshot"]
                    require(uncertain["receipts"][-1]["budget"] == "uncertain", "Root result settled while helper work remained live")
                    delivery = assert_retrospective_delivery(case)
                    require(delivery["member_count"] == len(items), "Restricted learning did not receive complete selected population")
                    check("standalone-same-agent-learning-complete-authorized-delivery", learning_session_id=learning_id,
                          engineering_agent="evaluator", learning_agent="evaluator", native_parent_id=None, delivery=delivery)

                    from native_review_oracle import dispatch_receipts
                    helper_dispatches = [row for row in dispatch_receipts(events(root)) if row["parent"]
                                         and row["parent"][0] == learning_id and row["binding"] == "observed"]
                    require(len(helper_dispatches) == 1, "Learning helper lacks an actual native dispatch binding")
                    helper = helper_dispatches[0]["child_session_id"]
                    (root / ("release-helper-" + helper)).write_text("release the original controlled helper response")
                    wait_for(root, lambda event: event["type"] == "native-event" and event["data"].get("type") == "session.execution.succeeded"
                             and event["data"].get("data", {}).get("sessionID") == helper, offset=learning_start)
                    idle(case.host, [learning_id, helper])
                    # The original helper finishes after the caller has lost its
                    # acknowledgement. First reconciliation occurs after restart.
                    case.restart()
                    scenario.host = case.host
                    completed = until(lambda: case.driver("recover"), lambda value: value["receipt"]["execution"] == "completed", "combined native completion")
                    check("lost-ack-and-late-helper-completion-recover-after-restart",
                          original_learning_session_id=learning_id, original_helper_session_id=helper,
                          original_uncertain_receipt=uncertain["receipts"][-1], recovered_receipt=completed["receipt"],
                          controlled_requests=4)
                    isolated_events = events(root, after=learning_start)
                    assert_no_engineering_input(isolated_events, engineering | {unknown_id})
                    require(engineering_foundation(case.host, learning, ledger, engineering | {unknown_id}) == foundation,
                            "Learning changed engineering conversation bytes or original engineering ledger records")
                    all_parents = {row["child_session_id"]: row["parent_session_id"] for row in owned_dispatches(events(root))}
                    all_parents.update({unknown_id: parent, helper: learning_id})
                    handbacks = native_handbacks(events(root), all_parents)
                    require(any(row["child_session_id"] == helper and row["session_id"] == learning_id for row in handbacks),
                            "Native learning helper handback did not remain inside learning")
                    helper_state = snapshot(learning, ledger, helper)
                    failures = [activity for activity in helper_state["activities"] if activity.get("outcome") == "failed"
                                and activity.get("detail") == "insights:learning-source"]
                    require(len(failures) == 2 and all(item.get("returned_bytes") == 0 for item in failures),
                            "Learning helper failed retrieval lost separate audit/resource records")
                    require(len({item.get("invocation", {}).get("call_id") for item in failures}) == 2
                            and all(item.get("actor", {}).get("session_id") == helper
                                    and item.get("invocation", {}).get("session_id") == helper
                                    and isinstance(item.get("elapsed_ms"), int) and item["elapsed_ms"] >= 0 for item in failures),
                            "Failed helper reads lost exact native invocation or resource attribution")
                    for session in (learning_id, helper):
                        require(not snapshot(learning, ledger, session)["batches"], "Learning activity entered engineering incremental processing")
                    assert_admissions(inventory(root), 4)
                    accounting = assert_helper_accounting(inventory(root))
                    require(completed["receipt"]["usage"]["requests"] == 4, "Authoritative receipt omitted helper resource usage")
                    check("helpers-failures-late-handbacks-stay-in-learning-context", helper_session_id=helper,
                          failed_retrievals=len(failures), zero_engineering_inputs=0,
                          learning_handbacks=[row for row in handbacks if row["child_session_id"] == helper],
                          controlled_root_requests=2, controlled_helper_requests=2, authoritative_total_requests=4,
                          failed_retrieval_audit=failures, accounting=accounting, engineering_foundation=foundation)

                    publication = case.driver("publish")
                    public_report = scenario.invoke(parent, "insights", report_query(publication))
                    require(public_report.get("report_id") == publication["report_id"]
                            and public_report.get("report_sha256") == publication["report_sha256"], "Existing public learning reader lost publication identity")
                    check("existing-s5-publication-and-public-reader", publication=publication, source_population=frozen["population_id"])
                    before_restart = inventory(root)
                    case.restart()
                    scenario.host = case.host
                    recovered = case.driver("recover")
                    again = case.driver("publish")
                    require(recovered["receipt"]["execution"] == "completed" and again == publication,
                            "Restart changed the original learning result or its publication")
                    after_restart = inventory(root)
                    assert_admissions(after_restart, 4)
                    require(after_restart["enrollments"] == before_restart["enrollments"], "Restart admitted new learning work")
                    reread = scenario.invoke(parent, "history", {"operation": "population", "population_id": frozen["population_id"],
                        "manifest_sha256": frozen["manifest_sha256"], "limit": 50})
                    require(reread["manifest_sha256"] == frozen["manifest_sha256"] and reread["member_count"] == len(items),
                            "Restart lost the frozen selected population")
                    check("restart-retains-purpose-population-result-and-publication", publication=publication,
                          original_learning_session_id=learning_id, controlled_requests=4)

                    case.restore()
                    scenario.host = case.host
                    restored = case.driver("execute")
                    republished = case.driver("publish")
                    require(restored["receipt"] == completed["receipt"] and republished == publication,
                            "Paired restore lost the original native result or changed its publication")
                    restored_isolation = case.driver("isolation-state")
                    require(restored_isolation["learning_is_excluded"] and not restored_isolation["original_is_learning"],
                            "Paired restore recovered an effect without restoring its trusted learning recipient exclusion")
                    assert_admissions(inventory(root), 4)
                    check("paired-restore-before-recipient-recovers-original-grant-result-and-exclusion",
                          snapshot_boundary="Prepared frozen population; no learning recipient, admission or provider effect yet",
                          surviving_owners=["native Session history", "controlled provider authority"],
                          publication=republished, original_receipt=restored["receipt"], isolation=restored_isolation)

                    extra_start = event_count(root)
                    before_refusal = inventory(root)["enrollments"][0]
                    for session, suffix in ((learning_id, "root"), (helper, "helper")):
                        request(case.host, "POST", "/api/session/" + session + "/prompt", {
                            "id": "msg_fixture_extra_" + suffix, "text": "Controlled extra-send refusal probe", "resume": True})
                    observed = until(lambda: inventory(root), lambda value:
                        value["enrollments"][0]["denied_sends"] > before_refusal["denied_sends"]
                        and value["enrollments"][0]["helper_denied_sends"] > before_refusal["helper_denied_sends"],
                        "both extra root/helper provider invocations refused")
                    idle(case.host, [learning_id, helper])
                    assert_no_engineering_input(events(root, after=extra_start), engineering | {unknown_id})
                    assert_admissions(observed, 4)
                    refused = assert_helper_accounting(observed, require_refusals=True)
                    require(case.driver("recover")["receipt"] == completed["receipt"],
                            "Refused extra sends changed an immutable completed receipt")
                    for session in (learning_id, helper):
                        require(not snapshot(learning, ledger, session)["batches"],
                                "Restored learning root/helper activity recursively entered engineering learning")
                    final_isolation = until(lambda: case.driver("isolation-state"),
                        lambda value: value["learning_is_excluded"] and value["helper_is_excluded"] and not value["original_is_learning"],
                        "restored native helper ancestry retains learning exclusion")
                    check("restored-root-and-helper-extra-sends-remain-refused-and-excluded", **refused, isolation=final_isolation)
                    frozen_increment_recovery(case, scenario, learning, ledger, check)
                    report["status"] = "PASS"
                finally:
                    if case:
                        journal = output / "authority-journal.json"
                        journal.write_text(json.dumps(inventory(root), indent=2) + "\n")
                        journal.chmod(0o600)
                        report["authority_journal_sha256"] = sha(journal)
                        case.close()
                        case = None
                    captured = audit.finalize(output / "audit.ndjson")
                    report["audit_sha256"], report["audit_bytes"], report["audit_receipts"] = captured.sha256, captured.byte_count, len(captured.events)
            report["cancelled_helper"] = cancelled_helper_recovery(args, root / "cancelled-profile", output / "cancelled-helper", check)
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = f"{type(error).__name__}: {error}"
    finally:
        usage = resource.getrusage(resource.RUSAGE_CHILDREN)
        report["resources"] = {"elapsed_seconds": time.monotonic() - started,
            "child_user_seconds": usage.ru_utime - initial_usage.ru_utime, "child_system_seconds": usage.ru_stime - initial_usage.ru_stime,
            "peak_child_rss_kib": usage.ru_maxrss, "qualification": "Whole fixture process observation; not per-model billing or a resource ceiling"}
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        (output / "report.json").chmod(0o600)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--opencode", type=Path, default=Path(shutil.which("opencode")) if shutil.which("opencode") else None)
    parser.add_argument("--bun", type=Path, default=Path(shutil.which("bun")) if shutil.which("bun") else None)
    parser.add_argument("--repository", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--plugin", type=Path, required=True)
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--expect-plugin-version", default="2.0.0-alpha.1")
    parser.add_argument("--expect-head", required=True)
    parser.add_argument("--report-directory", type=Path, required=True)
    parser.add_argument("--disable-filewatcher", action="store_true")
    parser.add_argument("--allow-dirty-development", action="store_true", help="Diagnostic run only; never final qualification evidence")
    args = parser.parse_args()
    require(args.opencode is not None and args.bun is not None, "Pinned OpenCode and Bun binaries are required")
    result = run(args)
    print(json.dumps({key: result.get(key) for key in ("status", "checks", "error")}))
    raise SystemExit(0 if result["status"] == "PASS" else 1)


if __name__ == "__main__":
    main()
