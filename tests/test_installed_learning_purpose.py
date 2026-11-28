"""Negative controls for the purpose qualifier's passive oracle, not native proof."""
from copy import deepcopy
import unittest

from installed_learning_purpose import assert_unknown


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


if __name__ == "__main__":
    unittest.main()
