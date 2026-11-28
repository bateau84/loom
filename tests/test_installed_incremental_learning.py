"""Counterexamples for the installed incremental receipt oracle, not native qualification."""
from copy import deepcopy
import hashlib
import json
import unittest

from installed_incremental_learning import assert_idle_driver, assert_no_automatic_effects, assert_parallel_driver, assert_wrapper_isolation
from test_installed_learning_stage4 import driver_plan, driver_receipts


def idle_fixture(job="b" * 16, session="owner"):
    receipts = driver_receipts(job, session)
    # Keep the real-shaped prompt, inbox and first provider/step identities.
    # A no-tool fixture turn has one stopped step and no execute/follow-up.
    first = []
    for receipt in receipts:
        if receipt["type"] in ("tool-before", "tool-after"):
            continue
        first.append(deepcopy(receipt))
        if receipt["type"] == "native-event" and receipt["data"]["type"] == "session.step.ended":
            first[-1]["data"]["data"]["finish"] = "stop"
            break
    plan = {"session_id": session, "job": job, "code_sha256": hashlib.sha256(b"").hexdigest(), "idle_only": True}
    return first, plan


def wrapper_fixture():
    def event(kind, value):
        return {"type": kind, "data": value}
    native = {"sessionID": "owner", "agent": "general", "messageID": "shared-assistant"}
    learning = {**native, "id": "outer-learning", "tool": "execute", "input": {"code": "learning script"}}
    engineering = {**native, "id": "outer-engineering", "tool": "execute", "input": {"code": "engineering script"}}
    inner = {**native, "id": "inner-learning", "tool": "loom_insights", "input": {"operation": "learning-source"}}
    other = {**native, "id": "inner-engineering", "tool": "loom_history", "input": {"operation": "read"}}
    observed = [event("tool-before", learning), event("tool-before", engineering), event("tool-before", inner),
                event("tool-before", other), event("permission-evaluate", {"sessionID": "owner", "agent": "general", "action": "read",
                    "source": {"type": "tool", "messageID": "shared-assistant", "id": "outer-learning"}, "effect": "allow"}),
                event("tool-after", {**inner, "status": "error"}), event("tool-after", {**other, "status": "completed"}),
                event("tool-after", {**learning, "status": "completed"}), event("tool-after", {**engineering, "status": "completed"})]
    invocation = {"session_id": "owner", "message_id": "shared-assistant", "call_id": "inner-learning"}
    activities = [{"invocation": invocation, "actor": {"session_id": "owner", "agent": "general"},
                   "detail": "insights:learning-source", "outcome": phase, "returned_bytes": 0} for phase in ("started", "failed")]
    activities.insert(1, {"invocation": {**invocation, "call_id": "outer-learning"}, "actor": {"session_id": "owner", "agent": "general"},
        "detail": "native-permission-wrapper/v1 " + json.dumps({"tool": "insights", "operation": "learning-source", "inner": invocation}),
        "outcome": "started", "returned_bytes": 0})
    ledger = [{"record": {"id": call["id"] + "-" + phase, "session_id": "owner", "agent": "general", "kind": "observation",
                "data": {"call_id": call["id"], "message_id": "shared-assistant", "tool": "execute", "phase": phase,
                         **({"learning_purpose": "contains-evaluation"} if call is learning and phase == "finished" else {})}}}
              for call in (learning, engineering) for phase in ("started", "finished")]
    originals = {"outer-engineering-started", "outer-engineering-finished"}
    state = {"activities": activities, "ledger": ledger, "batches": [{"state": "complete",
        "members": [{"source_refs": [{"kind": "ledger-record", "id": ident} for ident in sorted(originals)]}],
        "body": {"retained": {"concerns": [], "unfinished": []}}}]}
    plan = {"parallel_execute_sha256": [hashlib.sha256(code.encode()).hexdigest() for code in ("learning script", "engineering script")]}
    return observed, state, originals, plan


def parallel_driver_fixture():
    observed, planned = driver_receipts(), driver_plan()[0]
    for event in observed:
        if event["type"] == "model-request": event["data"]["model"]["variant"] = "default"
        if event["type"] == "native-event" and event["data"]["type"] == "session.step.started":
            event["data"]["data"]["model"]["variant"] = "default"
    first = next(event for event in observed if event["type"] == "tool-before")
    first["data"]["agent"] = "general"
    second = deepcopy(first)
    second["data"]["id"] += ":sibling"
    second["data"]["input"]["code"] = "return 'sibling';"
    observed.insert(observed.index(first) + 1, second)
    first_end = next(event for event in observed if event["type"] == "tool-after")
    first_end["data"]["agent"] = "general"
    observed.insert(observed.index(first_end) + 1, {"type": "tool-after", "data": {**deepcopy(second["data"]), "status": "completed"}})
    provider = [event for event in observed if event["type"] == "provider-request"][-1]
    for role, kind in (("assistant", "tool-call"), ("tool", "tool-result")):
        next(item["content"] for item in provider["data"]["prompt"] if item["role"] == role).append(
            {"type": kind, "toolName": "execute", "toolCallId": second["data"]["id"]})
    planned["parallel_execute_sha256"] = [planned.pop("code_sha256"), hashlib.sha256(b"return 'sibling';").hexdigest()]
    return observed, planned


class WrapperIsolationOracleTest(unittest.TestCase):
    def test_unique_inner_receipt_proves_exact_outer_isolation_and_preserves_its_parallel_sibling(self):
        observed, state, originals, plan = wrapper_fixture()
        result = assert_wrapper_isolation(observed, state, originals, plan)
        self.assertEqual(result["native_permission_correlations"], 1)
        self.assertEqual(result["unique_inner_invocations"], 1)
        self.assertEqual(result["unaffected_engineering_wrapper"], "outer-engineering")

    def test_missing_or_mismatched_native_receipts_cannot_be_replaced_by_product_audit(self):
        observed, state, originals, plan = wrapper_fixture()
        for field, value in (("agent", "another-agent"), ("sessionID", "another-session"), ("source", None)):
            with self.subTest(field=field):
                changed = deepcopy(observed)
                next(event["data"] for event in changed if event["type"] == "permission-evaluate")[field] = value
                with self.assertRaisesRegex(RuntimeError, "native permission"):
                    assert_wrapper_isolation(changed, state, originals, plan)
        with self.assertRaisesRegex(RuntimeError, "native permission"):
            assert_wrapper_isolation([event for event in observed if event["type"] != "permission-evaluate"], state, originals, plan)

    def test_old_shared_id_oracle_and_any_source_contamination_fail(self):
        observed, state, originals, plan = wrapper_fixture()
        for field in ("missing-binding", "frozen-wrapper", "increment-wrapper", "lost-engineering-wrapper", "reused-inner"):
            with self.subTest(field=field):
                receipts, changed, frozen = deepcopy(observed), deepcopy(state), set(originals)
                if field == "missing-binding": changed["activities"].pop(1)
                if field == "frozen-wrapper": frozen.add("outer-learning-started")
                if field == "increment-wrapper": changed["batches"][0]["members"][0]["source_refs"].append({"id": "outer-learning-started"})
                if field == "lost-engineering-wrapper": frozen.remove("outer-engineering-started")
                if field == "reused-inner": next(event["data"] for event in receipts if event["type"] == "tool-before" and event["data"]["tool"] == "loom_insights")["id"] = "outer-learning"
                with self.assertRaises(RuntimeError):
                    assert_wrapper_isolation(receipts, changed, frozen, plan)


class IncrementalDriverOracleTest(unittest.TestCase):
    def test_two_same_step_native_executes_account_for_one_model_decision_and_followup(self):
        observed, planned = parallel_driver_fixture()
        assert_parallel_driver(observed, planned)
        for defect in ("different-message", "serial-calls", "extra-model", "missing-followup", "model-variant"):
            with self.subTest(defect=defect):
                changed = deepcopy(observed)
                second = [event for event in changed if event["type"] == "tool-before"][1]
                if defect == "different-message": second["data"]["messageID"] = "another-message"
                if defect == "serial-calls":
                    changed.remove(second)
                    first_end = next(event for event in changed if event["type"] == "tool-after")
                    changed.insert(changed.index(first_end) + 1, second)
                if defect == "extra-model": changed.append(next(deepcopy(event) for event in changed if event["type"] == "model-request"))
                if defect == "model-variant": next(event["data"] for event in changed if event["type"] == "model-request")["model"]["variant"] = "unexpected"
                if defect == "missing-followup":
                    provider = [event for event in changed if event["type"] == "provider-request"][-1]
                    next(item["content"] for item in provider["data"]["prompt"] if item["role"] == "tool").pop()
                with self.assertRaises(RuntimeError): assert_parallel_driver(changed, planned)

    def test_one_no_tool_native_turn_has_one_explicit_driver_request(self):
        receipts, planned = idle_fixture()
        assert_idle_driver(receipts, planned)
        for kind in ("model-request", "provider-request", "tool-before"):
            with self.subTest(kind=kind):
                changed = deepcopy(receipts)
                changed.append(next((deepcopy(item) for item in receipts if item["type"] == kind),
                                    {"type": "tool-before", "data": {"tool": "execute"}}))
                with self.assertRaisesRegex(RuntimeError, "unexpected model/provider|unplanned tool"):
                    assert_idle_driver(changed, planned)

    def test_serial_engineering_and_idle_jobs_account_for_every_native_effect(self):
        normal = driver_receipts()
        normal_plan = driver_plan()[0]
        normal_plan["audit_start"] = 1
        idle_receipts, idle_plan = idle_fixture()
        idle_plan["audit_start"] = len(normal)
        combined = normal + idle_receipts[1:]
        expected = [normal_plan, idle_plan]
        result = assert_no_automatic_effects(combined, expected, "owner")
        self.assertEqual(result["planned_model_requests"], 3)
        self.assertEqual(result["automatic_model_requests"], 0)
        self.assertEqual(result["idle_turns"], 1)
        for unexpected in (
            {"type": "native-event", "data": {"type": "session.created", "data": {"sessionID": "learning-child"}}},
            {"type": "native-event", "data": {"type": "session.synthetic", "data": {"sessionID": "owner"}}},
            next(deepcopy(item) for item in idle_receipts if item["type"] == "model-request"),
        ):
            with self.subTest(unexpected=unexpected["type"]):
                with self.assertRaises(RuntimeError):
                    assert_no_automatic_effects([*combined, unexpected], expected, "owner")

    def test_no_tool_turn_cannot_hide_an_extra_admitted_input(self):
        receipts, planned = idle_fixture()
        changed = deepcopy(receipts)
        extra = next(deepcopy(item) for item in receipts if item["type"] == "native-event"
                     and item["data"]["type"] == "session.inbox.enqueued")
        extra["data"]["data"]["item"] = {"type": "synthetic", "payload": {"text": "Unrequested learning report"}}
        changed.append(extra)
        with self.assertRaisesRegex(RuntimeError, "extra or substituted input"):
            assert_idle_driver(changed, planned)


if __name__ == "__main__":
    unittest.main()
