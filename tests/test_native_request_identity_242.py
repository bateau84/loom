"""Exact installed OpenCode 2.4.2 declaration qualification, not runtime or billing proof.

The seven inspected declarations at upstream tag v2.4.2 (fc31a485) retain
the 2.3.0 modeled hook fields. The historical source-model and digest-checked
trace remain independent; this test fails if the new installed declarations
gain or lose any modeled field. It does not reinterpret old native records.
"""
from __future__ import annotations

import json
import re
import unittest
from pathlib import Path
from test_native_request_identity_230 import PUBLIC

REPOSITORY = Path(__file__).resolve().parents[1]


class Tagged242InstalledDeclarations(unittest.TestCase):
    def test_retained_modeled_hook_fields_match_exact_242_sdk(self):
        """Check actual declarations, not absence from our own projection table."""
        sdk = REPOSITORY / "node_modules/@opencode/plugin"
        self.assertEqual(json.loads((sdk / "package.json").read_text())["version"], "2.4.2")
        declarations = (sdk / "dist/promise/session.d.ts").read_text()
        interfaces = {
            "experimental.model.resolve": "SessionModelResolve",
            "model.request": "SessionModelRequest",
            "retry": "SessionRetry",
            "http.request": "SessionHttpRequest",
            "http.response": "SessionHttpResponse",
            "experimental.ws.handshake": "SessionWebSocketHandshake",
            "experimental.ws.send": "SessionWebSocketSend",
        }
        for event, interface in interfaces.items():
            with self.subTest(event=event):
                block = re.search(r"export interface " + interface + r" \{(.*?)^\}",
                                  declarations, re.MULTILINE | re.DOTALL)
                self.assertIsNotNone(block, interface)
                fields = re.findall(r"^\s*(?:readonly\s+)?(\w+)\??\s*:", block.group(1), re.MULTILINE)
                self.assertEqual(set(fields), set(PUBLIC[event]))



if __name__ == "__main__":
    unittest.main()
