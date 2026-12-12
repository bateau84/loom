"""Installed counterexample for unproven ordinary-parent child learning purpose.

The real OpenCode subagent tool dispatches same-role children with different
fixture intentions. Its native receipts establish parent/child structure, never
learning purpose. Production must retain their raw observations while withholding
automatic subject admission. Only the external provider is scripted. No test
calls registerDescendant, injects admission, or enables production inference.

Exit 0 means the conservative boundary passed, not that distinct engineering and
evaluation child eligibility is qualified. The overall status stays UNQUALIFIED.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import resource
import shutil
import subprocess
import tempfile
import time

from host_versions import SDK_VERSION
from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_incremental_learning import checkpoint_identity, member_sources, settled, snapshot
from installed_instruction_variants import verify_host_version
from installed_native_review import HOST, ReviewScenario
from installed_questions import audit_session, event_count, events
from native_review_oracle import call_key, dispatch_receipts


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def encoded(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def assert_unknown(state: dict) -> None:
    """A withheld child must remain observable without a successful checkpoint."""
    opportunity = state.get("opportunity") or {}
    require(opportunity.get("state") == "blocked" and opportunity.get("reason") == "learning-purpose-unavailable",
            "Unknown child purpose was not explicitly blocked")
    require(not state.get("batches") and state.get("legacy_batches") == 0,
            "Unknown child purpose reached automatic evidence processing")
    records = [row["record"] for row in state.get("ledger", [])]
    starts = {row["id"] for row in records if row.get("kind") == "observation"
              and row.get("data", {}).get("phase") == "started"}
    require(starts and any(row.get("kind") == "observation" and row.get("data", {}).get("phase") == "finished"
                          and row["data"].get("start_id") in starts for row in records),
            "Purpose uncertainty suppressed paired native source observations")


def assert_live_status(status: dict) -> None:
    """An inspection can expose a dirty or already persisted pending recheck."""
    opportunity = status.get("opportunity") or {}
    require(isinstance(status.get("queued"), bool), "Public status has no explicit native queue state")
    blocked_now = opportunity.get("state") == "blocked" and opportunity.get("reason") == "learning-purpose-unavailable"
    # The worker clears its in-memory dirty flag after persisting the pending
    # generation. queued=false does not make that durable work disappear.
    pending_now = opportunity.get("state") == "pending" and opportunity.get("reason") == "native-source-opportunity"
    require(blocked_now or pending_now, "Authorized public status lost the purpose block or its persisted recheck")


def settlement_generation(before: int, status: dict) -> int:
    assert_live_status(status)
    generation = status["opportunity"].get("generation")
    require(isinstance(generation, int) and not isinstance(generation, bool) and generation >= before,
            "Public status has no current native opportunity generation")
    # A queued dirty notice has not necessarily advanced the persisted row yet.
    # Require its next generation, not a second read of an old blocked row.
    return max(before + 1, generation + (1 if status.get("queued") is True else 0))


def assert_live_progress(progress: dict) -> dict:
    """A native read can expose the next persisted recheck before it blocks."""
    zero = {key: 0 for key in ("ledger", "objectives", "objective_links", "review_requests", "review_relationships")}
    inspect = {"tool": "insights", "arguments": {"operation": "evaluation-status"}}
    require(progress.get("items") == [] and progress.get("committed") == zero
            and progress.get("inference", {}).get("state") == "disabled",
            "Public child progress admitted evidence or enabled inference")
    if progress.get("state") == "blocked":
        require(progress.get("processing_block") == {"reason": "learning-purpose-unavailable", "inspect": inspect},
                "Blocked progress lost its exact purpose reason or status inspection")
    else:
        require(progress.get("state") == "pending" and progress.get("processing_block") is None,
                "Public child progress lost its explicit pending recheck")
    # evaluation-status is an existing documented read. Pending progress has no
    # block-specific link yet; following this request creates no model polling.
    return inspect


def blocked(learning: Path, ledger: Path, owner: str, *, minimum_generation=0, timeout=30) -> dict:
    deadline, observed = time.monotonic() + timeout, None
    while time.monotonic() < deadline:
        observed = snapshot(learning, ledger, owner)
        opportunity = observed.get("opportunity") or {}
        if opportunity.get("state") == "blocked":
            assert_unknown(observed)
            if opportunity["generation"] >= minimum_generation:
                return observed
        time.sleep(.05)
    raise RuntimeError("Child admission did not settle at the purpose boundary: " + encoded({
        "minimum_generation": minimum_generation, "opportunity": observed and observed["opportunity"]}))


def native_handbacks(observed: list[dict], parents: dict[str, str]) -> list[dict]:
    """Native subagent notices are conversation inputs, never learning isolation."""
    notices = []
    for event in observed:
        if event.get("type") != "native-event":
            continue
        native = event.get("data", {})
        require(native.get("type") != "session.synthetic", "Unexpected direct native synthetic event")
        if native.get("type") != "session.inbox.enqueued":
            continue
        data = native.get("data", {})
        item = data.get("item", {})
        if item.get("type") != "synthetic":
            continue
        metadata = item.get("payload", {}).get("metadata", {})
        child = metadata.get("childID")
        require(metadata.get("source") == "subagent" and child in parents
                and data.get("sessionID") == parents[child],
                "Unexpected synthetic inbox input or unbound native child handback")
        notices.append({"session_id": data["sessionID"], "child_session_id": child,
                        "input_id": data.get("inboxID"), "state": metadata.get("state")})
    return notices


def run(args) -> dict:
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    report = {"format": "loom-installed-learning-purpose/v1", "status": "UNQUALIFIED", "execution_status": "UNPROVEN",
              "checks": [], "production_inference": "UNQUALIFIED", "limitations": [
                  "Controlled disposable native Sessions, not recovered historical engineering evidence.",
                  "Native parent/dispatch/child structure does not establish evaluation purpose.",
                  "Same-role engineering and evaluation children are both withheld when purpose is unproven; distinct engineering-child eligibility remains unqualified.",
                  "Ordinary-parent dispatch observations remain purpose-unknown and may enter its evidence. Zero child-Session membership is not proof that every evaluation-generated parent dispatch is isolated.",
                  "Manual native subagent handbacks enter their immediate parent's conversation. This fixture does not qualify general evaluation-child conversation separation.",
                  "Fixture labels and prompts describe test intent only; they never grant runtime purpose, access or execution authority.",
                  "Known admitted learning-descendant coverage is a separate registered-hook/store fixture, not production dispatch proof.",
                  "The disposable host explicitly permits two subagent levels for the grandchild case; native default-depth behavior is a separate policy boundary.",
                  "The scripted external provider qualifies mechanics, not model reasoning or comprehension."]}
    host = None
    started, initial_usage = time.monotonic(), resource.getrusage(resource.RUSAGE_CHILDREN)
    try:
        require(args.opencode is not None and args.opencode.is_file(), "Pinned installed OpenCode binary unavailable")
        report["source_head"] = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        require(report["source_head"] == args.expect_head, "Native purpose proof differs from the expected candidate head")
        require(not subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip(),
                "Installed purpose qualification requires a clean exact candidate")
        report["candidate"] = installed_plugin_inventory(args.artifact.resolve(), args.plugin.resolve(), args.expect_plugin_version, SDK_VERSION)
        runtime = [repo / "server.ts", *[path for path in (repo / "src").rglob("*") if path.is_file()]]
        require(all((args.plugin / path.relative_to(repo)).is_file() and sha(path) == sha(args.plugin / path.relative_to(repo)) for path in runtime),
                "Installed production runtime differs from the candidate")
        report["runtime_files_checked"] = len(runtime)
        report["input_sha256"] = {name: sha(repo / name) for name in (
            "tests/installed_learning_purpose.py", "tests/installed_incremental_learning.py", "tests/installed_native_review.py",
            "tests/native_review_oracle.py", "tests/installed_questions.py", "tests/installed_host_smoke.py",
            "tests/installed_instruction_variants.py", "tests/question-host/server.ts", "tests/question-host/review-script.ts",
            "tests/question-host/provider.mjs", "package.json", "bun.lock", ".bun-version")}
        with tempfile.TemporaryDirectory(prefix="loom-native-purpose-") as temporary:
            root = Path(temporary).resolve()
            project = root / "project"
            project.mkdir()
            env = isolated_environment(root)
            env["LOOM_QUESTION_FIXTURE"] = str(root)
            if args.disable_filewatcher:
                env["OPENCODE_FILEWATCHER_DISABLE"] = "1"
                report["filewatcher"] = "disabled; watcher behavior unqualified"
            version = subprocess.check_output([str(args.opencode.resolve()), "--version"], text=True, env=env, timeout=15).strip()
            verify_host_version(version)
            report["host"] = {"version": version, "sha256": sha(args.opencode.resolve())}
            config = {"plugins": ["*", str(args.plugin.resolve()), str(repo / "tests/question-host")],
                      "agents": {agent: {"description": "Private learning-purpose qualification", "mode": mode,
                          "system": "Execute only the local scripted qualification job.", "model": "question-fixture/reader",
                          "permissions": [{"action": "*", "resource": "*", "effect": "allow"}]}
                          for agent, mode in (("general", "primary"), ("reviewer", "subagent"))},
                      "model": "question-fixture/reader", "update": "disable", "share": "disabled", "automations": False,
                      "experimental": {"subagent_depth": 2}}
            # A grandchild needs two permitted native levels. This is an explicit
            # disposable test profile, never a change to production depth policy
            # or a bypass of the native subagent permission/depth checks.
            report["native_profile"] = config
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(encoded(config))
            (project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\nlearning: {coalesce-ms: 250}\n")
            (project / "evidence-a.txt").write_text("Synthetic engineering source for the purpose-boundary qualifier.\n")
            (root / "jobs.json").write_text("{}")
            subprocess.run(["git", "init", "-q", str(project)], check=True, env=env, timeout=10)
            with audit_session(root) as audit:
                try:
                    host = PrivateHost(str(args.opencode.resolve()), project, env, output, "purpose")
                    require(json.loads(host.get("/api/info", "info")).get("version") == HOST, "Wrong installed native host")
                    host.wait_roster("/api/plugin", "plugins", lambda rows: all(any(row.get("id") == name
                        and row.get("state", {}).get("status") == "active" for row in rows) for name in ("loom", "loom.question.fixture")))
                    scenario = ReviewScenario(host, root)
                    parent = scenario.create()
                    learning = list(Path(env["XDG_STATE_HOME"]).rglob("learning.sqlite"))
                    ledger = list(Path(env["XDG_STATE_HOME"]).rglob("ledger.sqlite"))
                    require(len(learning) == len(ledger) == 1, "Expected one private source/store pair")
                    learning, ledger = learning[0], ledger[0]

                    def check(name, **evidence):
                        report["checks"].append({"name": name, "status": "PASS", **evidence})
                        print("PASS " + name, flush=True)

                    original = scenario.invoke(parent, "record", {"operation": "add", "session_only": True, "kind": "claim",
                        "statement": "Intent: investigate the network widget in an ordinary engineering Session."})
                    first = settled(learning, ledger, parent)
                    require(any(ref["id"] == original["id"] for ref in member_sources(first)), "Root engineering record was not processed")
                    require(first["actions"] == first["plans"] == first["objectives"] == first["legacy_batches"] == 0,
                            "Native root required an authored objective, Action or Plan")

                    # The same configured agent is used for contrary intentions.
                    # Labels never participate in production admission or the oracle.
                    engineering_job = scenario.add(nativeCalls=[{"tool": "read", "input": {"path": "evidence-a.txt"}}],
                        followupCode="return await tools.loom.record({operation:'add',session_only:true,kind:'result',statement:'Engineering child verified the synthetic source.'})")
                    engineering = scenario.dispatch(parent, engineering_job, "Engineering Coder task: inspect the network widget.")
                    engineering_id = engineering["child_session_id"]
                    evaluation_job = scenario.add(nativeCalls=[{"tool": "read", "input": {"path": "missing.txt"}}])
                    evaluation = scenario.dispatch(parent, evaluation_job, "Evaluation Researcher task: retrieve evidence for a retrospective.")
                    evaluation_id = evaluation["child_session_id"]
                    require(engineering_id != evaluation_id, "Native dispatch reused the engineering child")

                    # Retries execute through real Loom/native interfaces; no
                    # direct source-store lookup is supplied to the child model.
                    failed_query = {"operation": "learning-source", "batch_id": "missing-purpose-boundary-batch", "member_key": "missing-member", "source_index": 0}
                    retry_code = "let failures=0;for(let i=0;i<2;i++){try{await tools.loom.insights(" + encoded(failed_query) + ");}catch(error){failures++;}}if(failures!==2)throw Error('Expected actual retrieval failures');return failures;"
                    retry_start = event_count(root)
                    retry = scenario.command(evaluation_id, retry_code)
                    failures = [event["data"] for event in retry if event["type"] == "tool-after"
                                and event["data"].get("tool") in ("loom.insights", "loom_insights") and event["data"].get("status") == "error"]
                    require(len(failures) == 2, "Evaluation child did not execute both failed evidence retrieval attempts")
                    grandchild_job = scenario.add(nativeCalls=[{"tool": "read", "input": {"path": "missing.txt"}}])
                    grandchild = scenario.dispatch(evaluation_id, grandchild_job, "Evaluation retrieval retry delegated to another child.")
                    grandchild_id = grandchild["child_session_id"]
                    require(grandchild_id not in (parent, engineering_id, evaluation_id), "Native descendant identity was reused")
                    check("actual-native-child-and-grandchild-dispatch", parent_session=parent,
                          engineering_child=engineering, evaluation_child=evaluation, retrieval_descendant=grandchild,
                          same_native_agent="reviewer", purpose_from_role_or_prompt=False)

                    states = {}
                    for name, session in (("engineering", engineering_id), ("evaluation", evaluation_id), ("retrieval-descendant", grandchild_id)):
                        state = blocked(learning, ledger, session)
                        before_inspection_generation = state["opportunity"]["generation"]
                        progress = scenario.invoke(session, "insights", {"operation": "learning-progress", "limit": 5})
                        inspect = assert_live_progress(progress)
                        status = scenario.invoke(session, inspect["tool"], inspect["arguments"])
                        minimum_generation = settlement_generation(before_inspection_generation, status)
                        # This new inspection is itself a native opportunity.
                        # A truthful queued status must settle back to the same
                        # block with no batches; never poll by dispatching models.
                        state = blocked(learning, ledger, session, minimum_generation=minimum_generation)
                        states[name] = {"session_id": session, "opportunity": state["opportunity"], "raw_records": len(state["ledger"]),
                                        "automatic_batches": len(state["batches"]), "public_status": status["opportunity"],
                                        "public_status_queued": status.get("queued"), "public_progress_state": progress["state"],
                                        "pre_inspection_generation": before_inspection_generation, "required_settled_generation": minimum_generation,
                                        "observed_ledger_through": state["ledger"][-1]["sequence"], "followed_inspection": inspect}
                    check("unproven-child-purpose-withheld-with-original-observations", children=states,
                          distinct_engineering_child_eligibility="UNQUALIFIED")

                    observed = events(root)
                    native_failures = [event["data"] for event in observed if event["type"] == "tool-after"
                                       and event["data"].get("sessionID") in (evaluation_id, grandchild_id)
                                       and event["data"].get("tool") == "read" and event["data"].get("status") == "error"]
                    require(len(native_failures) == 2, "Native missing reads were not retained for the learning-labeled child/descendant")
                    evaluation_state = snapshot(learning, ledger, evaluation_id)
                    failed_audit = [activity for activity in evaluation_state["activities"] if activity.get("detail") == "insights:learning-source"
                                    and activity.get("outcome") == "failed"]
                    require(len(failed_audit) == 2 and all(item.get("returned_bytes") == 0 for item in failed_audit),
                            "Failed evidence retrieval lost separate resource/audit records")
                    check("failed-retrieval-retries-retained-without-subject-admission", native_missing_reads=len(native_failures),
                          supported_retrieval_failures=len(failed_audit), retry_calls=[list(call_key(item)) for item in failures],
                          retry_audit_start=retry_start)

                    continuation = scenario.invoke(parent, "record", {"operation": "add", "session_only": True, "kind": "qa", "verdict": "pass",
                        "statement": "Parent engineering continued after the failed evaluation retrieval attempts."})
                    later = settled(learning, ledger, parent)
                    require(checkpoint_identity(later)[:len(first["batches"])] == checkpoint_identity(first)
                            and len(later["batches"]) > len(first["batches"]), "Parent continuation rewrote or failed to extend committed evidence")
                    sources = member_sources(later)
                    require(any(ref["id"] == continuation["id"] for ref in sources), "Parent continuation was withheld with the uncertain children")
                    children = {engineering_id, evaluation_id, grandchild_id}
                    require(not any(ref.get("session_id") in children for ref in sources), "Child evidence contaminated the parent Session subject")
                    require(later["actions"] == later["plans"] == later["objectives"] == 0, "Child handling fabricated historical goals")
                    check("ordinary-root-continues-without-child-session-membership", earlier_checkpoints=len(first["batches"]),
                          later_checkpoints=len(later["batches"]), child_sources_in_parent=0, actions=0, plans=0, objectives=0,
                          evaluation_intended_parent_dispatch_separation="UNQUALIFIED: native dispatch purpose absent")

                    # Passive native receipts must account for exactly the three
                    # requested dispatches; no automatic evaluator is introduced.
                    receipts = dispatch_receipts(events(root))
                    require(len(receipts) == 3 and {item["child_session_id"] for item in receipts} == children
                            and all(item["binding"] == "observed" for item in receipts), "Unexpected or unbound native child dispatch")
                    created = {event["data"].get("data", {}).get("sessionID") for event in events(root)
                               if event["type"] == "native-event" and event["data"].get("type") == "session.created"}
                    require(created == {parent, *children}, "Learning created an unrequested native Session")
                    require(not any(event["type"] == "tool-before" and event["data"].get("tool") in ("loom_tweak", "loom.tweak")
                                    for event in events(root)), "Purpose classification changed native instructions")
                    handbacks = native_handbacks(events(root), {engineering_id: parent, evaluation_id: parent, grandchild_id: evaluation_id})
                    require({item["child_session_id"] for item in handbacks} == children,
                            "Expected native child handback inputs were not observed")
                    check("native-handbacks-accounted-with-conversation-separation-unqualified", handbacks=handbacks,
                          native_handback_inputs=len(handbacks), unexpected_synthetic_inputs=0,
                          general_evaluation_child_conversation_separation="UNQUALIFIED")
                    report["capabilities"] = {"direct_native_dispatch_child": "Verified", "native_child_evaluation_purpose": "Unavailable",
                        "unknown_purpose_automatic_admission": "Blocked", "genuine_engineering_child_automatic_eligibility": "UNQUALIFIED",
                        "evaluation_intended_parent_dispatch_separation": "UNQUALIFIED",
                        "general_evaluation_child_conversation_separation": "UNQUALIFIED",
                        "production_learning_dispatch": "Not enabled"}
                    report["execution_status"] = "PASS"
                finally:
                    if host is not None:
                        host.close()
                        host = None
                    captured = audit.finalize(output / "audit.ndjson")
                    report["audit_sha256"], report["audit_bytes"], report["audit_receipts"] = captured.sha256, captured.byte_count, len(captured.events)
    except Exception as error:
        report["status"] = report["execution_status"] = "FAIL"
        report["error"] = f"{type(error).__name__}: {error}"
    finally:
        usage = resource.getrusage(resource.RUSAGE_CHILDREN)
        report["resources"] = {"elapsed_seconds": time.monotonic() - started,
                               "child_user_seconds": usage.ru_utime - initial_usage.ru_utime,
                               "child_system_seconds": usage.ru_stime - initial_usage.ru_stime,
                               "peak_child_rss_kib": usage.ru_maxrss,
                               "qualification": "Process-level fixture resource observation; not per-model billing"}
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        (output / "report.json").chmod(0o600)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--opencode", type=Path, default=Path(shutil.which("opencode")) if shutil.which("opencode") else None)
    parser.add_argument("--repository", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--plugin", type=Path, required=True)
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--expect-plugin-version", default="2.0.0-alpha.1")
    parser.add_argument("--expect-head", required=True)
    parser.add_argument("--report-directory", type=Path, required=True)
    parser.add_argument("--disable-filewatcher", action="store_true")
    report = run(parser.parse_args())
    print(json.dumps({key: report.get(key) for key in ("status", "execution_status", "checks", "error")}))
    raise SystemExit(0 if report["execution_status"] == "PASS" else 1)


if __name__ == "__main__":
    main()
