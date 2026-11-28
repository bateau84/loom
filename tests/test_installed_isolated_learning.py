"""Discriminating negative controls for the installed isolation census."""
from copy import deepcopy
import json
import unittest

from installed_isolated_learning import assert_no_engineering_input, assert_population, owned_dispatches


class IsolatedLearningOracleTest(unittest.TestCase):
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
                      {"type": "native-event", "data": {"type": "session.synthetic", "data": {"sessionID": "learning"}}}):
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

    def test_shared_native_outer_identity_still_requires_distinct_owned_dispatches(self):
        def receipt(dispatch, child):
            return {"type": "tool-after", "data": {"tool": "loom.dispatch", "status": "completed", "sessionID": "parent",
                "messageID": "shared-message", "id": "shared-call", "result": {"content": json.dumps({"result": {
                    "dispatch_id": dispatch, "child_session_id": child}})}}}
        result = owned_dispatches([receipt("dispatch-a", "child-a"), receipt("dispatch-b", "child-b")], "parent")
        self.assertEqual(len(result), 2)
        with self.assertRaisesRegex(RuntimeError, "collided"):
            owned_dispatches([receipt("dispatch-a", "child-a"), receipt("dispatch-a", "child-b")], "parent")
        bad = receipt("dispatch-a", "child-a")
        bad["data"]["status"] = "error"
        with self.assertRaisesRegex(RuntimeError, "did not complete"):
            owned_dispatches([bad], "parent")


if __name__ == "__main__":
    unittest.main()
