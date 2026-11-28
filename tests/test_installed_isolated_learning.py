"""Discriminating negative controls for the installed isolation census."""
from copy import deepcopy
import json
import unittest

from installed_isolated_learning import (
    assert_concurrent_dispatch_identity, assert_helper_accounting, assert_native_source_blocked,
    assert_native_source_permission, assert_no_engineering_input,
    assert_population, owned_dispatches,
)


class IsolatedLearningOracleTest(unittest.TestCase):
    def test_native_source_denial_is_distinct_from_unknown_purpose(self):
        assert_native_source_blocked({"opportunity": {"state": "blocked", "reason": "native-authorization-unavailable"}})
        for opportunity in (None, {"state": "blocked", "reason": "learning-purpose-unavailable"},
                            {"state": "pending", "reason": "native-authorization-unavailable"},
                            {"state": "complete", "reason": None}):
            with self.assertRaisesRegex(RuntimeError, "authorization block"):
                assert_native_source_blocked({"opportunity": opportunity})

    def test_source_grants_require_exact_native_assertion_results_without_evaluate_hook(self):
        for allowed in (True, False):
            receipt = {"status": 200 if allowed else 403, "body": {"allowed": allowed},
                "event": {"type": "increment-native-permission", "data": {
                    "actor": {"session_id": "engineering", "agent": "general"}, "source_sessions": ["selected"],
                    "resources": ["loom:evidence:discover:session:selected"], "allowed": allowed}}}
            assert_native_source_permission(receipt, "engineering", ["selected"], allowed)
            for field, value in (("status", 200 if not allowed else 403), ("status", 400),
                                  ("body", {"allowed": not allowed})):
                altered = deepcopy(receipt)
                altered[field] = value
                with self.assertRaisesRegex(RuntimeError, "unexpected permission"):
                    assert_native_source_permission(altered, "engineering", ["selected"], allowed)
            for field, value in (("actor", {"session_id": "foreign", "agent": "general"}),
                                  ("source_sessions", ["later"]), ("source_sessions", ["selected", "later"]),
                                  ("resources", ["loom:evidence:discover:session:later"]), ("allowed", not allowed)):
                altered = deepcopy(receipt)
                altered["event"]["data"][field] = value
                with self.assertRaisesRegex(RuntimeError, "exact actor"):
                    assert_native_source_permission(altered, "engineering", ["selected"], allowed)
            altered = deepcopy(receipt)
            altered["event"]["type"] = "increment-native-policy"
            with self.assertRaisesRegex(RuntimeError, "exact actor"):
                assert_native_source_permission(altered, "engineering", ["selected"], allowed)

    def test_native_inbox_census_rejects_all_engineering_inputs(self):
        for kind in ("user", "synthetic"):
            event = {"type": "native-event", "data": {"type": "session.inbox.enqueued", "data": {
                "sessionID": "learning", "item": {"type": kind}}}}
            assert_no_engineering_input([event], {"engineering", "engineering-child"})
            for session in ("engineering", "engineering-child"):
                wrong = deepcopy(event)
                wrong["data"]["data"]["sessionID"] = session
                with self.assertRaisesRegex(RuntimeError, "injected"):
                    assert_no_engineering_input([wrong], {"engineering", "engineering-child"})

    def test_prompt_and_direct_synthetic_cannot_evade_the_census(self):
        for event in ({"type": "prompt", "data": {"sessionID": "engineering"}},
                      {"type": "native-event", "data": {"type": "session.synthetic", "data": {"sessionID": "learning"}}},
                      {"type": "tool-before", "data": {"sessionID": "engineering", "tool": "subagent"}},
                      {"type": "tool-after", "data": {"sessionID": "engineering", "tool": "loom.history"}},
                      {"type": "model-request", "data": {"sessionID": "engineering"}},
                      {"type": "provider-request", "data": {"headers": {"x-opencode-session-id": "engineering"}}}):
            with self.assertRaises(RuntimeError):
                assert_no_engineering_input([event], {"engineering"})

    def test_population_requires_every_selected_session_and_authored_original(self):
        members = [{"key": session, "source": {"session_id": session, "id": "original-" + session}}
                   for session in ("root", "child-a", "child-b", "grandchild")]
        originals = {item["source"]["id"] for item in members}
        sessions = {item["source"]["session_id"] for item in members}
        assert_population(members, originals, sessions, {"learning", "unknown"})
        for altered in (members[:-1], [*members, members[0]],
                        [*members, {"key": "learning", "source": {"session_id": "learning", "id": "other"}}],
                        [*members, {"key": "unknown", "source": {"session_id": "unknown", "id": "other"}}]):
            with self.assertRaises(RuntimeError):
                assert_population(altered, originals, sessions, {"learning", "unknown"})
        changed = deepcopy(members)
        changed[-1]["source"]["id"] = "unrelated-original"
        with self.assertRaisesRegex(RuntimeError, "omitted legitimate"):
            assert_population(changed, originals, sessions, {"learning", "unknown"})

    def test_unique_inner_native_calls_share_one_observed_outer_invocation(self):
        def receipt(dispatch, child):
            return {"type": "tool-after", "data": {"tool": "loom.dispatch", "status": "completed", "sessionID": "parent",
                "messageID": "shared-message", "id": "call-" + dispatch, "agent": "general", "result": {"content": json.dumps({"result": {
                    "dispatch_id": dispatch, "child_session_id": child}})}}}
        observed = [receipt("dispatch-a", "child-a"), receipt("dispatch-b", "child-b")]
        observed.insert(0, {"type": "tool-before", "data": {"tool": "execute", "sessionID": "parent",
            "messageID": "shared-message", "agent": "general", "id": "outer-call"}})
        result = owned_dispatches(observed, "parent")
        self.assertEqual(len(result), 2)
        identity = assert_concurrent_dispatch_identity(observed, result, "parent")
        self.assertEqual(identity["outer_call_id"], "outer-call")
        self.assertEqual(identity["inner_call_ids"], ["call-dispatch-a", "call-dispatch-b"])
        for field, value in (("call_id", "call-dispatch-a"), ("call_id", "outer-call"),
                             ("message_id", "foreign-message"), ("agent", "foreign-agent"),
                             ("parent_session_id", "foreign-parent")):
            altered = deepcopy(result)
            altered[1][field] = value
            with self.assertRaises(RuntimeError):
                assert_concurrent_dispatch_identity(observed, altered, "parent")
        with self.assertRaisesRegex(RuntimeError, "outer"):
            assert_concurrent_dispatch_identity(observed[1:], result, "parent")
        with self.assertRaisesRegex(RuntimeError, "collided"):
            owned_dispatches([receipt("dispatch-a", "child-a"), receipt("dispatch-a", "child-b")], "parent")
        bad = receipt("dispatch-a", "child-a")
        bad["data"]["status"] = "error"
        with self.assertRaisesRegex(RuntimeError, "did not complete"):
            owned_dispatches([bad], "parent")

    def test_helper_accounting_requires_exact_binding_shared_pool_terminal_and_refusal(self):
        row = {"issue_key": "issue", "session_id": "learning", "helper_session_id": "helper", "pool_key": "pool",
               "sends": 2, "helper_sends": 2, "request_limit": 2, "helper_request_limit": 2,
               "denied_sends": 1, "helper_denied_sends": 1, "binding_sha256": "binding"}
        binding = {"type": "helper-native-bound", "data": {"issue_key": "issue", "session_id": "helper",
                   "parent_session_id": "learning", "call_id": "call_helper_issue", "message_id": "native-message",
                   "agent": "reviewer", "pool_id": "pool", "admission_sha256": "binding"}}
        admitted = [{"type": "provider-admitted", "data": {"issue_key": "issue", "session_id": session,
                     "recipient_kind": kind, "pool_id": "pool", "admission_sha256": "binding",
                     "request_number": index, "local_units": 1}}
                    for index, (session, kind) in enumerate((("learning", "root"), ("helper", "helper"),
                                                           ("learning", "root"), ("helper", "helper")), 1)]
        terminal = {"type": "helper-native-terminal", "data": {"issue_key": "issue", "session_id": "helper",
                    "parent_session_id": "learning", "outcome": "succeeded", "helper_sends": 2,
                    "pool_id": "pool", "admission_sha256": "binding"}}
        denied = [{"type": "provider-attempt", "data": {"issue_key": "issue", "session_id": session,
                   "recipient_kind": kind, "admitted": False, "pool_id": "pool", "admission_sha256": "binding"}}
                  for session, kind in (("learning", "root"), ("helper", "helper"))]
        value = {"enrollments": [row], "pools": [{"pool_key": "pool", "capacity": 4, "reserved": 4, "consumed": 4}],
                 "events": [binding, *admitted, terminal, *denied]}
        result = assert_helper_accounting(value, require_refusals=True)
        self.assertEqual(result["total_requests"], 4)
        for event_index, field, replacement in ((0, "session_id", "foreign"), (0, "message_id", None),
                                                (2, "pool_id", "other-pool"), (2, "admission_sha256", "other-grant"),
                                                (5, "outcome", "running"), (7, "session_id", "engineering")):
            altered = deepcopy(value)
            altered["events"][event_index]["data"][field] = replacement
            with self.assertRaises(RuntimeError):
                assert_helper_accounting(altered, require_refusals=True)
        for key in ("reserved", "consumed"):
            altered = deepcopy(value)
            altered["pools"][0][key] = 3
            with self.assertRaises(RuntimeError):
                assert_helper_accounting(altered, require_refusals=True)
        with self.assertRaises(RuntimeError):
            assert_helper_accounting({**value, "events": value["events"][:-1]}, require_refusals=True)


if __name__ == "__main__":
    unittest.main()
