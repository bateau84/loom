"""Negative controls for the purpose qualifier's passive oracle, not native proof."""
from copy import deepcopy
import unittest

from installed_learning_purpose import assert_live_progress, assert_live_status, assert_unknown, native_handbacks, settlement_generation


def withheld():
    return {"opportunity": {"state": "blocked", "reason": "learning-purpose-unavailable"},
            "batches": [], "legacy_batches": 0,
            "ledger": [{"record": {"id": "start", "kind": "observation", "data": {"phase": "started"}}},
                       {"record": {"id": "finish", "kind": "observation", "data": {"phase": "finished", "start_id": "start"}}}]}


class PurposeAdmissionOracleTest(unittest.TestCase):
    def test_requires_explicit_purpose_boundary_and_preserved_originals(self):
        assert_unknown(withheld())
        changes = ({"opportunity": None}, {"opportunity": {"state": "idle", "reason": None}},
                   {"opportunity": {"state": "blocked", "reason": "native-authorization-unavailable"}},
                   {"batches": [{"state": "complete"}]}, {"legacy_batches": 1}, {"ledger": []})
        for change in changes:
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                assert_unknown({**withheld(), **change})

    def test_unpaired_finish_is_not_preserved_capture(self):
        state = deepcopy(withheld())
        state["ledger"][1]["record"]["data"]["start_id"] = "unrelated-start"
        with self.assertRaisesRegex(RuntimeError, "paired native source observations"):
            assert_unknown(state)

    def test_live_status_accepts_explicit_block_or_persisted_pending_recheck(self):
        assert_live_status({"queued": False, "opportunity": {"state": "blocked", "reason": "learning-purpose-unavailable"}})
        assert_live_status({"queued": True, "opportunity": {"state": "pending", "reason": "native-source-opportunity"}})
        assert_live_status({"queued": False, "opportunity": {"state": "pending", "reason": "native-source-opportunity"}})
        for status in ({"opportunity": {"state": "pending", "reason": "native-source-opportunity"}},
                       {"queued": 0, "opportunity": {"state": "pending", "reason": "native-source-opportunity"}},
                       {"queued": True, "opportunity": {"state": "idle", "reason": None}},
                       {"queued": True, "opportunity": {"state": "pending", "reason": "unexpected"}},
                       {"queued": False, "opportunity": {"state": "blocked", "reason": "unexpected"}},
                       {"queued": True, "opportunity": None}):
            with self.subTest(status=status), self.assertRaises(RuntimeError):
                assert_live_status(status)
        for opportunity in ({"state": "pending", "reason": "native-source-opportunity"},
                            {"state": "blocked", "reason": "learning-purpose-unavailable"}):
            for queued in (None, 0, 1, "false"):
                with self.subTest(opportunity=opportunity, queued=queued), self.assertRaises(RuntimeError):
                    assert_live_status({"queued": queued, "opportunity": opportunity})

    def test_queued_inspection_requires_a_newer_settled_generation(self):
        explicit = {"state": "blocked", "reason": "learning-purpose-unavailable", "generation": 4}
        self.assertEqual(settlement_generation(3, {"queued": True, "opportunity": explicit}), 5)
        self.assertEqual(settlement_generation(3, {"queued": False, "opportunity": explicit}), 4)
        self.assertEqual(settlement_generation(4, {"queued": False, "opportunity": explicit}), 5)
        pending = {"state": "pending", "reason": "native-source-opportunity", "generation": 4}
        self.assertEqual(settlement_generation(3, {"queued": True, "opportunity": pending}), 5)
        self.assertEqual(settlement_generation(3, {"queued": False, "opportunity": pending}), 4)
        self.assertEqual(settlement_generation(4, {"queued": False, "opportunity": pending}), 5)
        for generation in (None, 2, True):
            with self.subTest(generation=generation), self.assertRaises(RuntimeError):
                settlement_generation(3, {"queued": True, "opportunity": {**explicit, "generation": generation}})

    def test_progress_recheck_remains_empty_of_evidence_until_purpose_is_established(self):
        inspect = {"tool": "insights", "arguments": {"operation": "evaluation-status"}}
        progress = {"state": "pending", "processing_block": None, "items": [], "inference": {"state": "disabled"},
                    "committed": {key: 0 for key in ("ledger", "objectives", "objective_links", "review_requests", "review_relationships")}}
        self.assertEqual(assert_live_progress(progress), inspect)
        blocked = {**progress, "state": "blocked", "processing_block": {"reason": "learning-purpose-unavailable", "inspect": inspect}}
        self.assertEqual(assert_live_progress(blocked), inspect)
        for change in ({"state": "empty"}, {"state": "caught-up"}, {"items": [{}]}, {"inference": {"state": "enabled"}},
                       {"committed": {**progress["committed"], "ledger": 1}}, {"committed": {}},
                       {"processing_block": {"reason": "unexpected"}}, {"state": "blocked", "processing_block": None}):
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                assert_live_progress({**progress, **change})

    def test_native_handback_is_an_actual_input_bound_to_its_immediate_parent(self):
        receipt = {"type": "native-event", "data": {"type": "session.inbox.enqueued", "data": {
            "sessionID": "parent", "inboxID": "input", "item": {"type": "synthetic", "payload": {
                "metadata": {"source": "subagent", "childID": "child", "state": "completed"}}}}}}
        self.assertEqual(native_handbacks([receipt], {"child": "parent"}), [{"session_id": "parent",
                         "child_session_id": "child", "input_id": "input", "state": "completed"}])
        for parents in ({}, {"child": "another-parent"}):
            with self.subTest(parents=parents), self.assertRaisesRegex(RuntimeError, "unbound native child handback"):
                native_handbacks([receipt], parents)
        untrusted = deepcopy(receipt)
        untrusted["data"]["data"]["item"]["payload"]["metadata"]["source"] = "learning"
        with self.assertRaisesRegex(RuntimeError, "Unexpected synthetic inbox input"):
            native_handbacks([untrusted], {"child": "parent"})

    def test_direct_synthetic_event_cannot_disappear_from_the_oracle(self):
        with self.assertRaisesRegex(RuntimeError, "Unexpected direct native synthetic event"):
            native_handbacks([{"type": "native-event", "data": {"type": "session.synthetic"}}], {})


if __name__ == "__main__":
    unittest.main()
