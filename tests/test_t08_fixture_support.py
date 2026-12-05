import json
import os
import subprocess
import sqlite3
import symtable
import tempfile
import unittest
from pathlib import Path

from t08_fixture_support import VARIANTS, fixture_inputs, ledger_snapshot, install_owner_probe


class T08FixtureSupportTests(unittest.TestCase):
    def test_variations_keep_authorized_text_fixed(self):
        control = fixture_inputs("permitted-only")
        for variant in VARIANTS:
            observed = fixture_inputs(variant)
            self.assertEqual(observed["question"], control["question"])
            self.assertEqual(observed["b_question"], control["b_question"])
        self.assertNotEqual(fixture_inputs("denied-early")["order"],
                            fixture_inputs("denied-late")["order"])
        self.assertGreater(fixture_inputs("denied-cardinality")["extra_records"], 1)
        self.assertGreater(fixture_inputs("denied-degree")["extra_relations"], 0)

    def test_review_input_rejects_unknown_or_unbounded_fields(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "fixture.json"
            for invalid in ({"locator": "unapproved"}, {"extra_records": True},
                            {"extra_records": 1000}, {"padding": -1}, {"order": "other"}):
                path.write_text(json.dumps(invalid))
                with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                    fixture_inputs("denied-early", path)
            path.write_text(json.dumps({"b_text": "Changed synthetic private material", "extra_records": 3}))
            actual = fixture_inputs("denied-early", path)
            self.assertEqual(actual["b_text"], "Changed synthetic private material")
            self.assertEqual(actual["extra_records"], 3)

    def test_snapshot_preserves_exact_rows_without_mutating_database(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "ledger.sqlite"
            db = sqlite3.connect(path)
            db.execute("CREATE TABLE ledger(seq INTEGER PRIMARY KEY, id TEXT, action_id TEXT, session_id TEXT, kind TEXT, data TEXT)")
            db.execute("INSERT INTO ledger VALUES(1,'r',NULL,'s','result',?)", ('{ "unicode": "ø" }',))
            db.commit()
            db.close()
            before = path.read_bytes()
            observed = ledger_snapshot(path)
            self.assertEqual(observed["rows"][0]["data"], '{ "unicode": "ø" }')
            self.assertEqual(observed["rows"][0]["seq"], 1)
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(ledger_snapshot(path)["rows_sha256"], observed["rows_sha256"])

    def test_owner_probe_forwards_exact_argv_and_only_logs_owner_endpoint(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / "bin"
            binary.mkdir()
            gh = binary / "gh"
            gh.write_text('#!/bin/sh\nprintf "%s\\n" "$@"\n')
            gh.chmod(0o700)
            output = root / "output"
            output.mkdir()
            env = {"PATH": str(binary) + os.pathsep + os.environ["PATH"], "GH_TOKEN": "synthetic-secret"}
            install_owner_probe(root, env, output)
            argv = ["api", "--method", "GET", "/repos/bateau84/loom/git/commits/a"]
            result = subprocess.check_output(["gh", *argv], env=env, text=True)
            self.assertEqual(result.splitlines(), argv)
            subprocess.check_output(["gh", "api", "http://127.0.0.1/test"], env=env)
            raw = (output / "owner-io.ndjson").read_text()
            self.assertNotIn("synthetic-secret", raw)
            self.assertEqual(len(raw.splitlines()), 1)
            self.assertEqual(json.loads(raw)["endpoint"], argv[-1])


    def test_prepare_has_no_consumer_or_reopen(self):
        from installed_t08_observations import composed_journey
        for variant in ("permitted-only", "denied-late"):
            with self.subTest(variant=variant):
                calls = []
                class Capture:
                    index = 0
                    label = "setup"
                    def note(self, event, **data):
                        calls.append(("note", event))
                capture = Capture()
                def add(sid, statement, semantic, **extra):
                    calls.append(("producer", sid))
                    capture.index += 1
                    return {"record": {"key": {"id": str(capture.index)}},
                            "claims": [{"id": str(capture.index)}],
                            "record_references": [{"target": {"kind": "claim"},
                                                   "reference": {"kind": "known"}}]}
                def forbidden(*args, **kwargs):
                    self.fail("Consumer or unexpected callback during prepare")
                def stop(label, review):
                    self.assertTrue(review)
                    calls.append(("stop", label))
                report = {}
                composed_journey(Path("."), report, capture, variant, fixture_inputs(variant),
                                 ("a","b","c","noise"), forbidden, add, forbidden, stop,
                                 forbidden, forbidden)
                self.assertEqual(calls[-1], ("stop", "ordinary-fixture"))
                self.assertEqual(report["status"], "STOPPED FIXTURE PREPARED")
                self.assertEqual(report["producer_calls"], capture.index)

    def test_returned_continuation_recovers_exact_offer_and_bounds_cycles(self):
        from installed_t08_observations import find_returned_action
        continuation = {"purpose": "continue", "input": {"operation": "open-report", "handle": "returned"}}
        inspect = {"purpose": "inspect", "target": {"key": {"kind": "ci-job"}},
                   "input": {"operation": "inspect", "handle": "exact-returned"}}
        first = {"view": {"navigation": [continuation]}}
        second = {"view": {"navigation": [inspect]}}
        observed = []
        def follow(action):
            observed.append(action)
            return second
        self.assertIs(find_returned_action(first, "inspect", "ci-job", follow, self.fail), inspect)
        self.assertEqual(observed, [continuation])
        cycle = []
        self.assertIsNone(find_returned_action(first, "inspect", "ci-job", lambda _: first, cycle.append))
        self.assertEqual(cycle, [continuation])
        pages = []
        def next_page(action):
            pages.append(action)
            return {"view": {"navigation": [{"purpose": "continue",
                    "input": {"handle": str(len(pages))}}]}}
        self.assertIsNone(find_returned_action(first, "inspect", "ci-job", next_page, self.fail))
        self.assertEqual(len(pages), 7)


    def test_runner_gate_helpers_not_shadowed_by_legacy_locals(self):
        # Compilation alone does not catch an unbound local in another branch.
        runner = Path(__file__).with_name("installed_t05_journey.py")
        symbols = symtable.symtable(runner.read_text(encoding="utf-8"), str(runner), "exec")
        run_scope = next(scope for scope in symbols.get_children() if scope.get_name() == "run")
        for name in ("abandon", "claim", "digest", "seal"):
            with self.subTest(helper=name):
                self.assertTrue(run_scope.lookup(name).is_global(),
                                f"run shadows imported gate helper {name}")


if __name__ == "__main__":
    unittest.main()
