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

from installed_evaluator_execution import (
    Case, PROVIDER, assert_admissions, assert_retrospective_delivery, inventory, method, until,
)
from installed_evaluator_interpretations import report_query
from installed_host_smoke import installed_plugin_inventory, isolated_environment, require
from installed_incremental_learning import member_sources, settled, snapshot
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
                       "call_id": data.get("id"), "result": value})
    require(len({item["dispatch_id"] for item in result}) == len(result), "Owned dispatch identities collided")
    return result


def assert_no_engineering_input(observed, engineering):
    """Inspect the complete native inbox census, including synthetic handbacks."""
    for event in observed:
        data = event.get("data", {})
        if event.get("type") == "prompt":
            require(data.get("sessionID") not in engineering, "Learning admitted a prompt into engineering")
        if event.get("type") != "native-event":
            continue
        require(data.get("type") != "session.synthetic", "Unexpected direct synthetic event")
        if data.get("type") in ("session.inbox.enqueued", "session.inbox.delivered"):
            require(data.get("data", {}).get("sessionID") not in engineering,
                    "Learning injected an input or synthetic handback into engineering")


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
                  "model": "question-fixture/reader", "update": "disable", "share": "disabled",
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
        report["candidate"] = installed_plugin_inventory(args.artifact.resolve(), args.plugin, args.expect_plugin_version, HOST)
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
                    require(len({(row["message_id"], row["call_id"]) for row in dispatches}) == 1,
                            "Concurrent probe did not exercise a shared Code Mode outer identity")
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
                          shared_outer_identity=True, purpose_from_labels=False)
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
                    learning_start = event_count(root)
                    execution = case.driver("execute")
                    enrollment = inventory(root)["enrollments"]
                    require(len(enrollment) == 1, "Restricted learning created duplicate execution enrollments")
                    learning_id = enrollment[0]["session_id"]
                    learning_native = request(case.host, "GET", "/api/session/" + learning_id)
                    require(learning_native.get("parentID") is None and learning_native.get("agent") == "evaluator"
                            and learning_id not in engineering, "Learning recipient is not a separate same-agent standalone root")
                    held = until(lambda: inventory(root), lambda value: any(event["type"] == "provider-helper-held" for event in value["events"]),
                                 "learning helper reached its reserved held request")
                    require(execution["receipt"]["budget"] != "settled", "Root result settled while helper work remained live")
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
                    completed = until(lambda: case.driver("recover"), lambda value: value["receipt"]["execution"] == "completed", "combined native completion")
                    isolated_events = events(root, after=learning_start)
                    assert_no_engineering_input(isolated_events, engineering | {unknown_id})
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
                    for session in (learning_id, helper):
                        require(not snapshot(learning, ledger, session)["batches"], "Learning activity entered engineering incremental processing")
                    assert_admissions(inventory(root), 4)
                    require(completed["receipt"]["usage"]["requests"] == 4, "Authoritative receipt omitted helper resource usage")
                    check("helpers-failures-late-handbacks-stay-in-learning-context", helper_session_id=helper,
                          failed_retrievals=len(failures), zero_engineering_inputs=0,
                          learning_handbacks=[row for row in handbacks if row["child_session_id"] == helper],
                          controlled_root_requests=2, controlled_helper_requests=2, authoritative_total_requests=4)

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
                    report["status"] = "PASS"
                finally:
                    if case:
                        case.close()
                        case = None
                    captured = audit.finalize(output / "audit.ndjson")
                    report["audit_sha256"], report["audit_bytes"], report["audit_receipts"] = captured.sha256, captured.byte_count, len(captured.events)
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
