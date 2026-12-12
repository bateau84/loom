import copy
import unittest

from installed_t04_read import check_interrupted_nested


class InterruptedNestedReceiptTests(unittest.TestCase):
    def test_requires_matching_event_and_persisted_call(self):
        outer = {"id": "outer", "messageID": "message"}
        calls = [{"tool": "qualification.read", "status": "interrupted"}]
        event = {"metadata": {"toolCalls": calls}}
        messages = [{"id": "message", "content": [
            {"type": "tool", "id": "outer", "name": "execute",
             "state": {"metadata": {"toolCalls": copy.deepcopy(calls)}}},
        ]}]
        check_interrupted_nested(event, messages, outer)
        for mutation in ("event-status", "persisted-status", "wrong-message", "wrong-call", "missing-calls"):
            with self.subTest(mutation=mutation):
                e, m = copy.deepcopy(event), copy.deepcopy(messages)
                if mutation == "event-status":
                    e["metadata"]["toolCalls"][0]["status"] = "completed"
                elif mutation == "persisted-status":
                    m[0]["content"][0]["state"]["metadata"]["toolCalls"][0]["status"] = "error"
                elif mutation == "wrong-message":
                    m[0]["id"] = "other"
                elif mutation == "wrong-call":
                    m[0]["content"][0]["id"] = "other"
                else:
                    del m[0]["content"][0]["state"]["metadata"]["toolCalls"]
                with self.assertRaises(RuntimeError):
                    check_interrupted_nested(e, m, outer)
