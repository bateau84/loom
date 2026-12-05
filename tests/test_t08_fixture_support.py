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


class CitationWitnessTests(unittest.TestCase):
    def setUp(self):
        self.pin = {"key": {"kind": "ledger", "store_id": "store-a", "session_id": "producer", "record_id": "cited"},
                    "revision": "a" * 64, "representation": "ledger-original"}
        self.actor = {"session_id": "reader", "agent": "test-agent"}
        self.statement = "Manifest handoff retained exact ledger citation."
        self.evidence = {"role": "citation", "stage": "cited", "strength": "reported", "actor": self.actor,
                         "scope": "authored", "basis": [], "ref": {"state": "established", "pin": self.pin, "basis": [self.pin]}}
        self.claim = {"record": {"kind": "ledger", "store_id": "store-a", "session_id": "reader", "record_id": "new"},
                      "revision": "b" * 64, "slot": 0}
        self.identity = {"pin": self.pin, "representation_sha256": "a" * 64}
        self.citation = {"claim": self.claim, "actor": self.actor, "statement": self.statement, "source": self.identity}
        self.proposition = {"id": self.claim, "text": self.statement, "meaning": "authored", "attribution": self.actor,
                            "evidence": [self.evidence]}
        self.reasons = []
        self.cycles = []

    def inspect(self, pin, char):
        return {"purpose": "inspect", "label": "Inspect ledger", "description": "Exact returned original",
                "tool": "loom.history", "target": pin, "input": {"operation": "inspect", "handle": "sk1_" + char * 32}}

    def continuation(self, char):
        return {"purpose": "continue", "label": "Next page", "description": "Continue selection", "tool": "loom.history",
                "input": {"operation": "continue", "handle": "sk1_" + char * 32}}

    def page(self, navigation, propositions=None, char="s"):
        next_action = next((a for a in navigation if a["purpose"] == "continue"), None)
        return {"format": "loom-semantic-history/v1", "kind": "foundation", "status": "available", "comparison": None,
                "view": {"format": "loom-decision-foundation/v1", "question": self.statement, "scope_label": "requested local Sessions",
                         "as_of": "2026-12-05T12:00:00Z", "historical_or_current": "current", "subject": None, "intent": None,
                         "propositions": [self.proposition] if propositions is None else propositions, "gaps": [], "coverage": [],
                         "selection": "sk1_" + char * 32, "next": next_action["input"]["handle"] if next_action else None,
                         "navigation": navigation, "record_references": []}}

    def recover(self, first, follow=None):
        from installed_t08_observations import find_citation_action
        return find_citation_action(first, self.citation, follow or self.fail, self.cycles.append, self.reasons.append)

    def test_earlier_same_kind_wrong_before_exact(self):
        from installed_t08_observations import find_returned_action
        wrong = self.inspect({**self.pin, "key": {**self.pin["key"], "record_id": "different"}}, "w")
        exact = self.inspect(self.pin, "r")
        first = self.page([wrong, exact])
        self.assertIs(find_returned_action(first, "inspect", "ledger", self.fail, self.fail), wrong)
        self.assertIs(find_returned_action(first, "inspect", "ledger", self.fail, self.fail, target_pin=self.pin), exact)
        self.assertIs(self.recover(first), exact)

    def test_exact_only_on_returned_continuation(self):
        from installed_t08_observations import find_returned_action
        wrong = self.inspect({**self.pin, "key": {**self.pin["key"], "record_id": "different"}}, "w")
        exact, more = self.inspect(self.pin, "r"), self.continuation("n")
        first = self.page([wrong, more])
        calls = []
        def follow(returned):
            calls.append(returned)
            return self.page([exact], [], "t")
        self.assertIs(find_returned_action(first, "inspect", "ledger", follow, self.fail, target_pin=self.pin), exact)
        self.assertEqual(calls, [more])
        calls.clear()
        self.assertIs(self.recover(first, follow), exact)
        self.assertEqual(calls, [more])

    def test_wrong_revision_representation_and_missing_exact(self):
        for pin in ({**self.pin, "revision": "c" * 64}, {**self.pin, "representation": "owner-original"}):
            with self.subTest(pin=pin):
                self.assertIsNone(self.recover(self.page([self.inspect(pin, "w")])))
        self.assertIsNone(self.recover(self.page([])))

    def test_unrelated_or_inexact_provenance_never_recovers(self):
        exact = self.inspect(self.pin, "r")
        for p in ({**self.proposition, "id": {**self.claim, "slot": 1}},
                  {**self.proposition, "evidence": []},
                  {**self.proposition, "evidence": [{**self.evidence, "role": "support"}]},
                  {**self.proposition, "evidence": [{**self.evidence, "ref": {**self.evidence["ref"], "pin": {**self.pin, "revision": "c" * 64}}}]}):
            with self.subTest(p=p):
                self.assertIsNone(self.recover(self.page([exact], [p])))
        self.assertIsNone(self.recover(self.page([exact], [])))

    def test_cycle_bound_and_changed_page(self):
        exact, more = self.inspect(self.pin, "r"), self.continuation("n")
        first = self.page([more])
        self.assertIsNone(self.recover(first, lambda _: first))
        self.assertEqual(self.cycles, [more])
        calls = []
        def chain(returned):
            calls.append(returned)
            return self.page([self.continuation(str(len(calls)))], [], str(len(calls)))
        self.assertIsNone(self.recover(first, chain))
        self.assertEqual(len(calls), 7)
        calls.clear()
        def last(returned):
            calls.append(returned)
            return self.page([exact if len(calls) == 7 else self.continuation(str(len(calls)))], [], str(len(calls)))
        self.assertIs(self.recover(first, last), exact)
        self.assertEqual(len(calls), 7)
        changed = self.page([exact], [], "t")
        changed["view"]["as_of"] = "2026-12-06T12:00:00Z"
        self.assertIsNone(self.recover(first, lambda _: changed))

    def test_ack_and_persisted_edge_bound_to_exact_row(self):
        import hashlib
        from installed_t08_observations import bind_citation, IncompleteWitness
        raw = {"id": "new", "session_id": "reader", "agent": "test-agent", "kind": "result",
               "data": {"statement": self.statement, "semantic_v1": {"version": 1, "statement": {"evidence": [self.evidence]}}}}
        data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
        row = {"id": "new", "session_id": "reader", "kind": "result", "data": data, "seq": 2, "action_id": None}
        record = {"key": self.claim["record"], "revision": hashlib.sha256(data.encode()).hexdigest(), "representation": "ledger-original"}
        ack = {"format": "loom-semantic-record/v1", "record": record, "claims": [{"id": {**self.claim, "revision": record["revision"]},
                "qualification": "authored", "scope": {}}], "navigation": [], "record_references": []}
        before = {"store_id": "store-a", "rows": [{"id": "existing"}]}
        after = {"store_id": "store-a", "rows": [*before["rows"], row]}
        result = bind_citation(ack, before, after, "reader", self.statement, self.identity)
        self.assertEqual(result["claim"], ack["claims"][0]["id"])
        self.assertEqual(result["source"], self.identity)
        for invalid in (None, {**ack, "claims": []}, {**ack, "record": {**record, "revision": "c" * 64}}):
            with self.assertRaises(IncompleteWitness):
                bind_citation(invalid, before, after, "reader", self.statement, self.identity)
        with self.assertRaises(IncompleteWitness):
            bind_citation(ack, before, before, "reader", self.statement, self.identity)
        with self.assertRaises(IncompleteWitness):
            bind_citation(ack, before, after, "reader", self.statement, {**self.identity, "pin": {**self.pin, "revision": "d" * 64}})

    def test_original_reference_and_recovery_digest(self):
        from installed_t08_observations import citation_reference, verify_citation_original, IncompleteWitness
        exact = self.inspect(self.pin, "r")
        reference = {"target": {"kind": "source", "pin": self.pin}, "reference": {"kind": "returned", "target_kind": "source", "handle": "sk1_" + "z" * 32}}
        wrong = {**reference, "target": {"kind": "source", "pin": {**self.pin, "revision": "b" * 64}}}
        original = {"format": "loom-semantic-history/v1", "kind": "original", "status": "available", "fragment": {"from": 0},
                    "representation": self.identity, "record_references": [wrong, reference]}
        self.assertEqual(citation_reference(original, exact), (self.identity, reference))
        verify_citation_original(original, exact, self.citation)
        with self.assertRaises(IncompleteWitness):
            verify_citation_original({**original, "representation": {**self.identity, "representation_sha256": "c" * 64}}, exact, self.citation)
        with self.assertRaises(IncompleteWitness):
            citation_reference({**original, "record_references": [wrong]}, exact)

    def test_query_has_no_source_locator_or_old_handle(self):
        from installed_t08_observations import citation_question
        query = citation_question(self.citation, ("producer-a", "producer-c"))
        self.assertEqual(query, {"operation": "discover", "question": self.statement, "limit": 1,
                                 "scope": {"kind": "domains", "domains": [{"kind": "session", "session_id": sid}
                                            for sid in ("reader", "producer-a", "producer-c")]}})

    def test_focused_input_is_sealed_and_not_a_denied_variant(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "inputs.json"
            path.write_text('{"observation_mode":"retained-citation-followup"}')
            result = fixture_inputs("permitted-only", path)
            self.assertEqual(result.pop("observation_mode"), "retained-citation-followup")
            self.assertEqual(result, fixture_inputs("permitted-only"))
            with self.assertRaises(ValueError):
                fixture_inputs("denied-late", path)
            path.write_text('{"observation_mode":"retained-citation-followup","question":"different"}')
            with self.assertRaises(ValueError):
                fixture_inputs("permitted-only", path)


if __name__ == "__main__":
    unittest.main()
