import json
import os
import subprocess
import sqlite3
import symtable
import tempfile
import time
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
               "data": {"statement": self.statement, "semantic_v1": {"version": 1, "statement": {
                   "evidence": [self.evidence], "dependencies": {"required": [{"kind": "source", "pin": self.pin}],
                                                                   "qualification": "identified"}}}}}
        before = {"store_id": "store-a", "rows": [{"id": "existing"}]}

        def persisted(raw):
            data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
            row = {"id": "new", "session_id": "reader", "kind": "result", "data": data, "seq": 2, "action_id": None}
            record = {"key": self.claim["record"], "revision": hashlib.sha256(data.encode()).hexdigest(), "representation": "ledger-original"}
            ack = {"format": "loom-semantic-record/v1", "record": record, "claims": [{"id": {**self.claim, "revision": record["revision"]},
                    "qualification": "authored", "scope": {}}], "navigation": [], "record_references": []}
            return ack, record, {"store_id": "store-a", "rows": [*before["rows"], row]}

        ack, record, after = persisted(raw)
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

    def test_persisted_dependency_must_include_exact_citation_pin(self):
        import copy
        import hashlib
        from installed_t08_observations import bind_citation, IncompleteWitness
        other = {**self.pin, "revision": "d" * 64}
        persisted_pin = {**self.pin, "resolution": {"owner": "internal"}}
        base = {"id": "new", "session_id": "reader", "agent": "test-agent", "kind": "result",
                "data": {"statement": self.statement, "semantic_v1": {"version": 1, "statement": {
                    "evidence": [self.evidence], "dependencies": {"required": [], "qualification": "identified"}}}}}
        before = {"store_id": "store-a", "rows": [{"id": "existing"}]}

        def bind(required, drop=False):
            raw = copy.deepcopy(base)
            statement = raw["data"]["semantic_v1"]["statement"]
            statement["dependencies"]["required"] = required
            if drop:
                del statement["dependencies"]
            data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
            row = {"id": "new", "session_id": "reader", "kind": "result", "data": data, "seq": 2, "action_id": None}
            revision = hashlib.sha256(data.encode()).hexdigest()
            record = {"key": self.claim["record"], "revision": revision, "representation": "ledger-original"}
            ack = {"format": "loom-semantic-record/v1", "record": record, "claims": [{"id": {**self.claim, "revision": revision},
                    "qualification": "authored", "scope": {}}], "navigation": [], "record_references": []}
            return bind_citation(ack, before, {"store_id": "store-a", "rows": [*before["rows"], row]},
                                 "reader", self.statement, self.identity)

        # Evidence edge alone is insufficient: every non-exact dependency shape is rejected.
        for name, required, drop in (("empty", [], False), ("absent", [], True),
                                     ("different revision", [{"kind": "source", "pin": other}], False),
                                     ("claim kind", [{"kind": "claim", "claim": self.claim}], False),
                                     ("wrong kind with exact pin", [{"kind": "local", "pin": self.pin}], False)):
            with self.subTest(name), self.assertRaises(IncompleteWitness):
                bind(required, drop)
        # The owner-only resolution field is ignored; the public pin must otherwise match exactly.
        self.assertEqual(bind([{"kind": "source", "pin": other}, {"kind": "source", "pin": persisted_pin}])["source"], self.identity)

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


class RawAcquisitionCommandTests(unittest.TestCase):
    """Run the documented Reviewer-only command with a synthetic local executable."""

    @staticmethod
    def command():
        text = Path(__file__).with_name("T08-H1.md").read_text(encoding="utf-8")
        blocks = [b for b in text.split("```bash\n")[1:] if b.startswith("umask 077\n")]
        if len(blocks) != 1:
            raise AssertionError("expected exactly one raw acquisition command")
        return blocks[0].split("\n```", 1)[0]

    def run_command(self, behavior, job="144422090856"):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            gh = directory / "synthetic-gh"
            gh.write_text("#!/bin/sh\n" + behavior + "\n")
            gh.chmod(0o700)
            work = directory / "work"
            work.mkdir()
            script = f"RAW_FLAG=(); JOB={job}; GH={gh}\n" + self.command()
            result = subprocess.run(["bash", "-c", script], cwd=work, capture_output=True, text=True, timeout=60)
            raw = work / "raw-log.bin"
            return result.returncode, raw.stat().st_size if raw.exists() else None

    def test_limit_is_explicit_bytes_not_shell_block_units(self):
        command = self.command()
        self.assertIn("prlimit --fsize=524288:524288", command)
        self.assertNotIn("ulimit", command)

    def test_exact_bound_succeeds_and_oversize_is_stopped_at_bound(self):
        self.assertEqual(self.run_command("head -c 524288 /dev/zero"), (0, 524288))
        status, size = self.run_command("head -c 2097152 /dev/zero")
        self.assertNotEqual(status, 0)
        self.assertLessEqual(size, 524288)

    def test_nonzero_acquisition_exit_fails_even_with_small_output(self):
        status, _ = self.run_command("printf partial; exit 7")
        self.assertNotEqual(status, 0)

    def test_unlisted_job_is_refused_before_acquisition(self):
        status, size = self.run_command("head -c 1 /dev/zero", job="1")
        self.assertNotEqual(status, 0)
        self.assertIsNone(size)


def required_owner_fixture(test):
    """Real Capture over a private directory plus a fake owner honoring disable-github."""
    from installed_t08_observations import Capture, dump
    tmp = tempfile.TemporaryDirectory()
    test.addCleanup(tmp.cleanup)
    root = Path(tmp.name) / "fixture"
    root.mkdir()
    output = Path(tmp.name) / "output"
    output.mkdir()
    (output / "owner-io.ndjson").touch()
    return root, Capture(output), dump


class RequiredOwnerLossTests(unittest.TestCase):
    def setUp(self):
        self.pin = {"key": {"kind": "ci-job", "repo": {"host": "github.com", "repository_id": 1}, "run": 2, "attempt": 1, "job": 3},
                    "revision": "a" * 64, "representation": "owner-original"}
        self.identity = {"pin": self.pin, "representation_sha256": "b" * 64}
        self.citation = {"source": self.identity}
        self.recipient = "recipient"
        self.root, self.capture, self.dump = required_owner_fixture(self)
        self.fresh = 0
        self.behavior = {}
        self.toggle_seen = []

    def acquire(self):
        self.fresh += 1
        return {"purpose": "inspect", "label": "Inspect", "description": "Exact", "tool": "loom.history", "target": self.pin,
                "input": {"operation": "inspect", "handle": "sk1_" + str(self.fresh) * 32}}

    def original(self):
        return {"format": "loom-semantic-history/v1", "kind": "original", "status": "available", "fragment": {"from": 0},
                "representation": self.identity, "record_references": []}

    def follow(self, sid, action, label):
        """Record the call exactly as Capture does and consult the toggle as the fixture owner does."""
        disabled = (self.root / "disable-github").exists()
        self.toggle_seen.append(disabled)
        name = self.capture.begin(sid, {"name": "history", "role": "direct", "input": action["input"]}, 0)
        directory = self.capture.calls / name
        trace = self.capture.output / "owner-io.ndjson"
        mode = self.behavior.get("disabled" if disabled else len(self.toggle_seen), None)
        events = []
        gate = {"type": "owner-gate-refused", "at": time.time_ns() // 1_000_000, "data": {"control": "disable-github"}}
        if self.behavior.get("always_refuse") or (disabled and mode != "delivered"):
            result = {"kind": "failure", "status": "unavailable", "view": None, "representation": None}
            if disabled and mode == "invalidated":
                # Unrelated handle invalidation: refused before any owner gate or lookup.
                result["status"] = "invalidated"
            elif disabled and mode == "stale-gate":
                events.append({**gate, "at": 1})
            elif disabled and mode == "wrong-control":
                events.append({**gate, "data": {"control": "other"}})
            elif disabled:
                events.append(gate)
            if disabled and mode == "after-audience":
                events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [], "metadata": {"purpose": "historical-engineering-evidence"}}})
            if disabled and mode == "released-failure":
                events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [], "metadata": {"view_sha256": "d" * 64}}})
            if disabled and mode == "transport" and trace.exists():
                with trace.open("a") as stream:
                    stream.write('{"event":"gh-exec-attempt"}\n')
        else:
            result = self.original()
            events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [], "metadata": {"view_sha256": "c" * 64}}})
            if self.behavior.get("control_gate"):
                events.append(gate)
            if trace.exists():
                with trace.open("a") as stream:
                    stream.write('{"event":"gh-exec-attempt"}\n')
        self.dump(directory / "events.json", events)
        self.dump(directory / "observation-end.json", {"owner_io_offset": self.capture.owner_io_offset(), "ended_ns": time.time_ns()})
        if self.behavior.get("mutate"):
            self.behavior["mutate"](directory, disabled)
        return result

    def observe(self):
        from installed_t08_observations import observe_required_owner_loss
        return observe_required_owner_loss(self.root, self.capture, self.recipient, self.citation, self.acquire, self.follow)

    def test_matched_controls_and_correlated_pre_authorization_refusal(self):
        result = self.observe()
        self.assertEqual(result["status"], "OBSERVED", result)
        self.assertEqual(self.toggle_seen, [False, True, False])
        self.assertEqual(result["disabled"]["owner_gate_refusals"], 1)
        self.assertEqual(result["enabled"]["owner_gate_refusals"], 0)
        self.assertEqual(result["disabled"]["boundary"], "refused-before-audience-assertion")
        self.assertFalse(result["disabled"]["owner_transport_attempted"])
        self.assertEqual(result["enabled"]["boundary"], "delivered")
        self.assertEqual(result["restored"]["boundary"], "delivered")
        self.assertEqual(len({result[k]["call"] for k in ("enabled", "disabled", "restored")}), 3)
        self.assertEqual(self.fresh, 3)
        self.assertFalse((self.root / "disable-github").exists())

    def test_refusal_boundary_after_audience_or_transport_is_reported_not_assumed(self):
        for mode, boundary, attempted in (("after-audience", "refused-after-audience-assertion-before-owner-transport", False),
                                          ("transport", "owner-transport-attempted", True)):
            with self.subTest(mode=mode):
                self.setUp()
                self.behavior = {"disabled": mode}
                result = self.observe()
                self.assertEqual((result["status"], result["disabled"]["boundary"], result["disabled"]["owner_transport_attempted"]),
                                 ("OBSERVED", boundary, attempted), result)

    def test_unrelated_handle_invalidation_cannot_be_credited_to_owner_loss(self):
        # Fresh exact actions fail whether or not the owner is disabled.
        self.behavior = {"always_refuse": True}
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("enabled control", result["reason"])
        self.assertFalse((self.root / "disable-github").exists())
        self.assertEqual(self.toggle_seen, [False])

    def test_fixture_gate_emits_the_audit_the_observer_requires(self):
        # Contract between the Python observer and the TypeScript fixture host.
        host = Path(__file__).with_name("t05-host") / "server.ts"
        text = host.read_text(encoding="utf-8")
        self.assertEqual(text.count('audit("owner-gate-refused",{control:"disable-github"})'), 1)
        gate = text[text.index("const enabled=()=>{"):]
        gate = gate[:gate.index("\n    }")]
        self.assertLess(gate.index('existsSync(join(root,"disable-github"))'), gate.index("owner-gate-refused"))

    def test_middle_only_unrelated_invalidation_is_not_owner_loss(self):
        # Enabled and restored fresh actions deliver; only the disabled-window
        # action is invalidated, before any owner gate or lookup.
        self.behavior = {"disabled": "invalidated"}
        result = self.observe()
        self.assertEqual(self.toggle_seen[:2], [False, True])
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("owner gate", result["reason"])
        self.assertNotEqual(result["disabled"].get("boundary"), "refused-before-audience-assertion")
        self.assertFalse((self.root / "disable-github").exists())

    def test_gate_evidence_must_be_the_disable_control_inside_the_disabled_call(self):
        for mode in ("stale-gate", "wrong-control"):
            with self.subTest(mode=mode):
                self.setUp()
                self.behavior = {"disabled": mode}
                result = self.observe()
                self.assertEqual(result["status"], "INCOMPLETE", result)
                self.assertIn("owner gate", result["reason"])
        self.setUp()
        self.behavior = {"control_gate": True}
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("control", result["reason"])

    def test_restored_fresh_action_must_deliver(self):
        # Delivered before disabling, still refused after restoration: not attributable to the toggle alone.
        self.behavior = {3: "refuse-after"}
        original = self.follow

        def follow(sid, action, label):
            if len(self.toggle_seen) == 2:
                self.behavior["always_refuse"] = True
            return original(sid, action, label)
        self.follow = follow
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("restored control", result["reason"])
        self.assertFalse((self.root / "disable-github").exists())

    def test_disabled_call_that_delivers_is_not_owner_loss(self):
        self.behavior = {"disabled": "delivered"}
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("disabled", result["reason"])

    def test_failure_that_still_released_a_view_is_not_non_delivery(self):
        self.behavior = {"disabled": "released-failure"}
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("non-delivery", result["reason"])

    def test_call_outside_the_toggle_window_is_not_correlated(self):
        def before_toggle(directory, disabled):
            if disabled:
                invocation = json.loads((directory / "invocation.json").read_text())
                invocation["started_ns"] = 1
                self.dump(directory / "invocation.json", invocation)
        self.behavior = {"mutate": before_toggle}
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("toggle window", result["reason"])

    def test_unmatched_action_or_recipient_is_not_a_control(self):
        original = self.acquire
        calls = []

        def acquire():
            action = original()
            calls.append(action)
            if len(calls) == 3:
                action = {**action, "purpose": "expand"}
            return action
        self.acquire = acquire
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("matched", result["reason"])
        self.assertFalse((self.root / "disable-github").exists())

    def test_toggle_is_restored_when_the_disabled_follow_raises(self):
        original = self.follow

        def follow(sid, action, label):
            if (self.root / "disable-github").exists():
                raise RuntimeError("synthetic host failure")
            return original(sid, action, label)
        self.follow = follow
        with self.assertRaises(RuntimeError):
            self.observe()
        self.assertFalse((self.root / "disable-github").exists())

    def test_missing_owner_trace_is_incomplete_not_zero_attempts(self):
        (self.capture.output / "owner-io.ndjson").unlink()
        result = self.observe()
        self.assertEqual(result["status"], "INCOMPLETE", result)
        self.assertIn("owner I/O", result["reason"])


INTEGRATED_MAIN = "8cc119b22be74ce9be884f85478c443302c8650a"
PREVIOUS_BASE = "73b46f7c5aee3f69572e5652993144c8e5a9c8cc"


class BaseBindingTests(unittest.TestCase):
    def test_runner_and_runbook_bind_the_same_integrated_main(self):
        import re
        runner = Path(__file__).with_name("installed_t05_journey.py").read_text(encoding="utf-8")
        runbook = Path(__file__).with_name("T08-H1.md").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r'^T08_BASE = "([0-9a-f]{40})"$', runner, re.M), [INTEGRATED_MAIN])
        self.assertEqual(re.findall(r"^BASE=([0-9a-f]{40})$", runbook, re.M), [INTEGRATED_MAIN])
        self.assertNotIn(PREVIOUS_BASE, runner)
        self.assertNotIn(PREVIOUS_BASE, runbook.replace("`" + PREVIOUS_BASE + "`", ""),
                         "stale baseline outside an explicit historical reference")


class CiFocusedInputTests(unittest.TestCase):
    MODE = "ci-citation-recovery"

    def supply(self, variant, value):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "inputs.json"
            path.write_text(json.dumps(value))
            return fixture_inputs(variant, path)

    def test_ci_focused_mode_is_sealed_permitted_only_and_distinct(self):
        result = self.supply("permitted-only", {"observation_mode": self.MODE})
        self.assertEqual(result.pop("observation_mode"), self.MODE)
        self.assertEqual(result, fixture_inputs("permitted-only"))
        retained = self.supply("permitted-only", {"observation_mode": "retained-citation-followup"})
        self.assertEqual(retained["observation_mode"], "retained-citation-followup")

    def test_ci_focused_mode_refuses_variants_extra_fields_and_unknown_modes(self):
        for variant in VARIANTS:
            if variant != "permitted-only":
                with self.subTest(variant=variant), self.assertRaises(ValueError):
                    self.supply(variant, {"observation_mode": self.MODE})
        for invalid in ({"observation_mode": self.MODE, "question": "different"},
                        {"observation_mode": self.MODE, "extra_records": 1},
                        {"observation_mode": "ci-citation-recovery-extended"},
                        {"observation_mode": ["ci-citation-recovery"]},
                        {"observation_mode": None}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.supply("permitted-only", invalid)

    def test_default_and_denied_inputs_are_unchanged(self):
        self.assertNotIn("observation_mode", fixture_inputs("permitted-only"))
        for variant in VARIANTS:
            self.assertNotIn("observation_mode", fixture_inputs(variant))

    def test_producer_preparation_is_identical_in_every_mode(self):
        from installed_t08_observations import composed_journey

        def prepare(config):
            calls = []

            class Capture:
                index = 0
                label = "setup"

                def note(self, event, **data):
                    calls.append(("note", event, self.label))

            capture = Capture()

            def add(sid, statement, semantic, **extra):
                capture.index += 1
                calls.append(("producer", sid, statement, json.dumps(semantic, sort_keys=True), extra.get("kind")))
                return {"record": {"key": {"id": str(capture.index)}}, "claims": [{"id": str(capture.index)}],
                        "record_references": [{"target": {"kind": "claim"}, "reference": {"kind": "known"}}]}

            def forbidden(*args, **kwargs):
                self.fail("Consumer or unexpected callback during prepare")

            report = {}
            composed_journey(Path("."), report, capture, "permitted-only", config, ("a", "b", "c", "noise"),
                             forbidden, add, forbidden, lambda label, review: calls.append(("stop", label)),
                             forbidden, forbidden)
            return calls, report

        default, default_report = prepare(fixture_inputs("permitted-only"))
        for mode in ("retained-citation-followup", self.MODE):
            with self.subTest(mode=mode):
                focused, report = prepare({**fixture_inputs("permitted-only"), "observation_mode": mode})
                self.assertEqual(focused, default)
                self.assertEqual(report["producer_calls"], 5)
                self.assertEqual(sum(1 for c in focused if c[0] == "producer"), 5)
                self.assertEqual(report["status"], "STOPPED FIXTURE PREPARED")
                self.assertNotIn("observation_mode", report)


class ScriptedHost:
    """Scripted stand-in for the installed host used only to drive the real journey code.

    Uses the real Capture, the real SQLite Store snapshot reader and the real fixture
    toggle semantics; it is not an installed-path substitute and proves no product behaviour.
    """

    QUESTION = fixture_inputs("permitted-only")["question"]

    def __init__(self, test, faults=()):
        import hashlib
        from installed_t08_observations import Capture
        self.hashlib = hashlib
        self.faults = set(faults)
        self.tmp = tempfile.TemporaryDirectory()
        test.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "fixture"
        self.output = Path(self.tmp.name) / "output"
        self.root.mkdir()
        self.output.mkdir()
        (self.output / "owner-io.ndjson").touch()
        self.store = self.root / "store.sqlite"
        db = sqlite3.connect(self.store)
        db.execute("CREATE TABLE ledger(seq INTEGER PRIMARY KEY, id TEXT, action_id TEXT, session_id TEXT, kind TEXT, data TEXT)")
        db.commit()
        db.close()
        (self.root / "prepared.json").write_text(json.dumps({"path": str(self.store), "storeID": "store-a"}))
        self.capture = Capture(self.output)
        self.epoch = 0
        self.sessions = 0
        self.handles = {}
        self.citations = {}
        self.log = []
        self.restarts = []
        self.permissions = []
        repo = {"host": "github.com", "repository_id": 1378151150}
        self.pins = {
            "ledger": {"key": {"kind": "ledger", "store_id": "store-a", "session_id": "prod-a", "record_id": "r-a"},
                       "revision": "a" * 64, "representation": "ledger-original"},
            "ci-job": {"key": {"kind": "ci-job", "repo": repo, "run": 47153775923, "attempt": 1, "job": 144422090856},
                       "revision": "etag", "representation": "owner-original"},
            "git-document": {"key": {"kind": "git-document", "repo": repo, "root": "", "commit": "f" * 40,
                                     "path": "docs/anchors/semantic-engineering.md", "blob": "e" * 40},
                             "revision": "blob", "representation": "git-blob"},
        }
        self.digests = {"ledger": "a" * 64, "ci-job": "d" * 64, "git-document": "c" * 64}
        self.fragments = 3
        self.producers = ("prod-a", "prod-b", "prod-c", "prod-noise")

    # -- helpers -------------------------------------------------------
    def handle(self, payload):
        value = "sk1_" + str(len(self.handles)).zfill(32)
        self.handles[value] = (self.epoch, payload)
        return value

    def action(self, purpose, pin, operation, payload):
        return {"purpose": purpose, "label": purpose, "description": purpose, "tool": "loom.history",
                **({"target": pin} if pin is not None else {}),
                "input": {"operation": operation, "handle": self.handle(payload)}}

    def foundation(self, navigation, question=None, **view):
        return {"format": "loom-semantic-history/v1", "kind": "foundation", "status": "available",
                "view": {"format": "loom-decision-foundation/v1", "question": question or self.QUESTION,
                         "scope_label": "requested local Sessions", "as_of": "2026-12-05T12:00:00Z",
                         "historical_or_current": "current", "subject": None, "selection": "sk1_selection",
                         "next": next((n["input"]["handle"] for n in navigation if n["purpose"] == "continue"), None),
                         "navigation": navigation, "record_references": [], "propositions": [], **view}}

    def failure(self, status="invalidated"):
        return {"kind": "failure", "status": status, "view": None, "representation": None}

    def original(self, kind, index=0):
        pin = self.pins[kind]
        total = 10 * self.fragments if kind == "ci-job" else 10
        count = self.fragments if kind == "ci-job" else 1
        start = 10 * index
        digest = self.digests[kind]
        if kind == "ci-job" and index == 1 and "changed_stream" in self.faults:
            digest = "0" * 64
        reference = {"target": {"kind": "source", "pin": pin},
                     "reference": {"kind": "returned", "target_kind": "source",
                                   "handle": self.handle(("source", kind))}}
        navigation = []
        if index + 1 < count and not (kind == "ci-job" and "short_raw" in self.faults and index + 2 >= count):
            navigation.append(self.action("continue", None, "continue", ("fragment", kind, index + 1)))
        if kind == "ci-job" and index == 0:
            navigation.append(self.action("expand", {"kind": "source", "pin": pin}, "expand", ("inverse", kind, 0)))
        end = start + 10
        if kind == "ci-job" and "short_raw" in self.faults and index + 2 >= count and index > 0:
            end = start + 5
        return {"format": "loom-semantic-history/v1", "kind": "original", "status": "available",
                "representation": {"pin": pin, "representation_sha256": digest},
                "fragment": {"from": start, "to": end, "total_characters": total, "total_utf8_bytes": total,
                             "content_json_sha256": digest},
                "record_references": [reference] if index == 0 else [], "navigation": navigation}

    def inverse(self, index):
        pin = self.pins["ci-job"]
        subject = pin if not (index == 1 and "wrong_inverse_subject" in self.faults) else {**pin, "revision": "other"}
        navigation = []
        more = index == 0 and "no_inverse_continuation" not in self.faults
        if "inverse_unbounded" in self.faults or more:
            navigation.append(self.action("continue", None, "continue", ("inverse", "ci-job", index + 1)))
        return self.foundation(navigation, subject={"ref": {"pin": subject}})

    def recovery(self, citation):
        kind = citation["kind"]
        pin = citation["pin"]
        offered = pin
        if kind == "ci-job" and "wrong_pin_offer" in self.faults:
            offered = {**pin, "revision": "different-revision"}
        navigation = [] if (kind == "ci-job" and "no_ci_inspect" in self.faults) else [
            self.action("inspect", offered, "inspect", ("original", kind))]
        evidence = {"role": "citation", "stage": "cited", "strength": "reported", "actor": citation["actor"],
                    "scope": "authored", "basis": [], "ref": {"state": "established", "pin": pin, "basis": [pin]}}
        proposition = {"id": citation["claim"], "text": citation["statement"], "meaning": "authored",
                       "attribution": citation["actor"], "evidence": [evidence]}
        return self.foundation(navigation, citation["statement"], propositions=[proposition])

    # -- native callbacks ----------------------------------------------
    def session(self, role):
        self.sessions += 1
        return f"{role}-{self.sessions}"

    def set_permissions(self, sid, role, rules):
        self.permissions.append((sid, role, len(rules)))

    def restart(self, label, review=False):
        self.epoch += 1
        self.calls_at_restart = self.capture.index
        self.restarts.append((label, review))

    def record(self, sid, value):
        reference = value["semantic"]["evidence"][0]["ref"]
        epoch, payload = self.handles[reference["handle"]]
        kind = payload[1]
        pin = self.pins[kind]
        actor = {"session_id": sid, "agent": "scripted"}
        evidence = {"role": "citation", "stage": "cited", "strength": "reported", "actor": actor, "scope": "authored",
                    "basis": [], "ref": {"state": "established", "pin": pin, "basis": [pin]}}
        raw = {"id": f"cite-{kind}", "session_id": sid, "agent": "scripted", "kind": "result",
               "data": {"statement": value["statement"], "semantic_v1": {"version": 1, "statement": {
                   "evidence": [evidence], "dependencies": {"required": [{"kind": "source", "pin": pin}]}}}}}
        data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
        db = sqlite3.connect(self.store)
        db.execute("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)",
                   (raw["id"], None, sid, "result", data))
        db.commit()
        db.close()
        key = {"kind": "ledger", "store_id": "store-a", "session_id": sid, "record_id": raw["id"]}
        revision = self.hashlib.sha256(data.encode()).hexdigest()
        record = {"key": key, "revision": revision, "representation": "ledger-original"}
        claim = {"record": key, "revision": revision, "slot": 0}
        self.citations[value["statement"]] = {"kind": kind, "pin": pin, "actor": actor, "claim": claim,
                                              "statement": value["statement"]}
        return {"format": "loom-semantic-record/v1", "record": record,
                "claims": [{"id": claim, "qualification": "authored", "scope": {}}],
                "navigation": [], "record_references": []}, []

    def history(self, sid, value):
        events = []
        operation = value["operation"]
        if operation == "discover" and "scope" not in value:
            self.log.append(("discover-exploratory", sid))
            return self.foundation([self.action("inspect", self.pins[k], "inspect", ("original", k))
                                    for k in ("ledger", "ci-job", "git-document")]), events
        if operation == "discover":
            citation = self.citations.get(value["question"])
            self.log.append(("discover-recovery", sid, citation["kind"] if citation else None,
                             tuple(d["session_id"] for d in value["scope"]["domains"])))
            return (self.recovery(citation) if citation else self.foundation([], value["question"])), events
        epoch, payload = self.handles[value["handle"]]
        if epoch != self.epoch:
            self.log.append(("stale-handle", operation))
            return self.failure(), events
        self.log.append((operation, payload[0], payload[1] if len(payload) > 1 else None, sid))
        if payload[0] == "original":
            kind = payload[1]
            if kind == "ci-job":
                disabled = (self.root / "disable-github").exists()
                if disabled and "disabled_invalidation" in self.faults:
                    return self.failure(), events
                if disabled:
                    events.append({"type": "owner-gate-refused", "at": time.time_ns() // 1_000_000,
                                   "data": {"control": "disable-github"}})
                    return self.failure("unavailable"), events
                with (self.output / "owner-io.ndjson").open("a") as stream:
                    stream.write('{"event":"gh-exec-attempt"}\n')
            events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [],
                                                        "metadata": {"view_sha256": "c" * 64}}})
            return self.original(kind), events
        if payload[0] == "fragment":
            return self.original(payload[1], payload[2]), events
        if payload[0] == "inverse":
            return self.inverse(payload[2]), events
        return self.failure(), events

    def invoke(self, sid, role, name, value, prompt=None, final_action=None, cancelled=False, permission_reply=None):
        index = self.capture.begin(sid, {"name": name, "role": role, "input": value}, 0)
        result, events = self.record(sid, value) if name == "record" else self.history(sid, value)
        text = "# Result\n\n## Complete machine-readable result\n\n    " + json.dumps({"result": result})
        nested = [{"data": {"status": "completed", "result": {"content": text}}}]
        return self.capture.finish(index, events, nested)

    def run(self, mode, producers=None):
        from installed_t08_observations import composed_journey

        def forbidden(*args, **kwargs):
            raise AssertionError("producer or interrupt callback during resume")

        config = {**fixture_inputs("permitted-only"), "observation_mode": mode}
        self.report = {}
        composed_journey(self.root, self.report, self.capture, "permitted-only", config, producers or self.producers,
                         self.session, forbidden, self.invoke, self.restart, self.set_permissions, forbidden,
                         resume=True)
        return self.report

    def recovery_kinds(self):
        return [e[2] for e in self.log if e[0] == "discover-recovery"]


class CiFocusedJourneyTests(unittest.TestCase):
    MODE = "ci-citation-recovery"

    def host(self, *faults):
        return ScriptedHost(self, faults)

    def test_setup_writes_three_citations_then_recovers_only_the_ci_citation(self):
        host = self.host()
        report = host.run(self.MODE)
        self.assertEqual(report["observation_mode"], self.MODE)
        self.assertEqual(report["status"], "OBSERVATION SEQUENCE FINISHED")
        self.assertEqual(report["acceptance"], "NOT ASSESSED")
        # Mixed document/ledger/CI dependencies remain recorded as setup, in the same Store.
        self.assertEqual(sorted(host.citations[s]["kind"] for s in host.citations),
                         ["ci-job", "git-document", "ledger"])
        db = sqlite3.connect(host.store)
        self.assertEqual(db.execute("SELECT COUNT(*) FROM ledger").fetchone()[0], 3)
        db.close()
        # One restart and a fresh recipient; only the CI citation is recovered afterwards.
        self.assertEqual(host.restarts, [("retained-references", False)])
        witnesses = report["retained_citation_witnesses"]
        self.assertEqual(witnesses["ci-job"]["status"], "OBSERVED")
        for kind in ("ledger", "git-document"):
            self.assertEqual(witnesses[kind]["status"], "RECORDED; RECOVERY PENDING")
        self.assertEqual(report["recovery_omitted_by_mode"], ["ledger", "git-document"])
        # Ledger/document recovery acceptance exercises are not repeated.
        self.assertEqual(set(host.recovery_kinds()), {"ci-job"})
        self.assertFalse([e for e in host.log if e[0] == "stale-handle"])

    def test_recovery_query_scope_keeps_producers_and_recipient(self):
        host = self.host()
        host.run(self.MODE)
        scopes = {e[3] for e in host.log if e[0] == "discover-recovery"}
        self.assertEqual(len(scopes), 1)
        (scope,) = scopes
        self.assertEqual(scope[1:], ("prod-a", "prod-c"))
        self.assertEqual(scope[0], "direct-1")  # citation writer, not the fresh recipient
        recipients = {e[1] for e in host.log if e[0] == "discover-recovery"}
        self.assertEqual(len(recipients), 1)
        self.assertNotIn(scope[0], recipients)

    def test_ci_witnesses_use_returned_actions_and_complete_fragments(self):
        host = self.host()
        report = host.run(self.MODE)
        self.assertEqual(report["ci_inverse_followup"]["status"], "OBSERVED")
        self.assertEqual(report["ci_inverse_followup"]["pages"], 2)
        self.assertEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON")
        self.assertEqual(report["ci_raw_comparison"]["fragments"], host.fragments)
        self.assertEqual(report["ci_raw_comparison"]["source"], {
            "pin": host.pins["ci-job"], "representation_sha256": host.digests["ci-job"]})
        owner = report["required_owner_unavailable"]
        self.assertEqual(owner["status"], "OBSERVED", owner)
        self.assertEqual([owner[k]["boundary"] for k in ("enabled", "disabled", "restored")],
                         ["delivered", "refused-before-audience-assertion", "delivered"])
        self.assertFalse((host.root / "disable-github").exists())

    def test_call_correlated_owner_evidence_is_counts_only_and_marks_unobserved_internals(self):
        host = self.host()
        report = host.run(self.MODE)
        evidence = report["ci_owner_correlation"]
        self.assertEqual(evidence["status"], "OBSERVED")
        self.assertTrue(evidence["not_observed"])
        calls = evidence["calls"]
        self.assertTrue(calls)
        allowed = {"call", "operation", "started_ns", "ended_ns", "audience_assertions", "owner_gate_refusals",
                   "released_view", "owner_transport_attempts", "status"}
        for call in calls:
            self.assertLessEqual(set(call), allowed)
        serialized = json.dumps(evidence)
        for private in ("sk1_", "direct-", "prod-", "github_pat", "\"input\"", "\"job\""):
            self.assertNotIn(private, serialized)
        # Observed attempts and the fixture guard's refusal are distinct counters.
        self.assertTrue(any(c["owner_transport_attempts"] for c in calls))
        self.assertEqual(sum(c["owner_gate_refusals"] for c in calls), 1)
        self.assertEqual([c["call"] for c in calls], list(range(host.calls_at_restart + 1, host.capture.index + 1)),
                         "exactly the post-restart recipient calls")

    def test_owner_evidence_is_unavailable_not_inferred_without_trace(self):
        from installed_t08_observations import owner_correlation
        host = self.host()
        host.run(self.MODE)
        self.assertEqual(owner_correlation(host.capture, host.calls_at_restart + 1, host.capture.index,
                                           "direct-2")["status"], "OBSERVED")
        (host.output / "owner-io.ndjson").unlink()
        result = owner_correlation(host.capture, host.calls_at_restart + 1, host.capture.index, "direct-2")
        self.assertEqual(result["status"], "UNAVAILABLE")
        self.assertTrue(all(c["status"] == "UNAVAILABLE" for c in result["calls"]))
        self.assertTrue(all("owner_transport_attempts" not in c for c in result["calls"]))

    def test_exact_ci_recovery_failure_is_incomplete_and_runs_no_followup(self):
        for fault in ("no_ci_inspect", "wrong_pin_offer"):
            with self.subTest(fault=fault):
                host = self.host(fault)
                report = host.run(self.MODE)
                self.assertEqual(report["retained_citation_witnesses"]["ci-job"]["status"], "INCOMPLETE")
                for name in ("ci_inverse_followup", "ci_raw_comparison", "required_owner_unavailable"):
                    self.assertEqual(report[name]["status"], "INCOMPLETE")
                    self.assertIn("recovery not established", report[name]["reason"])
                self.assertNotIn("ci_owner_correlation", report)
                self.assertEqual(report["acceptance"], "NOT ASSESSED")

    def test_absent_unbounded_or_wrong_inverse_continuation_is_not_accepted(self):
        for fault in ("no_inverse_continuation", "wrong_inverse_subject", "inverse_unbounded"):
            with self.subTest(fault=fault):
                report = self.host(fault).run(self.MODE)
                self.assertEqual(report["ci_inverse_followup"]["status"], "INCOMPLETE")
                self.assertTrue(report["ci_inverse_followup"]["reasons"])
                # Other witnesses are independent observations, not hidden by this gap.
                self.assertEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON")

    def test_incomplete_or_changed_raw_stream_is_not_pending_comparison(self):
        for fault in ("short_raw", "changed_stream"):
            with self.subTest(fault=fault):
                report = self.host(fault).run(self.MODE)
                self.assertEqual(report["ci_raw_comparison"]["status"], "INCOMPLETE")
                self.assertEqual(report["ci_inverse_followup"]["status"], "OBSERVED")

    def test_refusal_without_the_owner_toggle_gate_is_not_required_owner_loss(self):
        report = self.host("disabled_invalidation").run(self.MODE)
        owner = report["required_owner_unavailable"]
        self.assertEqual(owner["status"], "INCOMPLETE")
        self.assertIn("owner gate", owner["reason"])

    def test_existing_retained_mode_still_recovers_all_three_citations(self):
        host = self.host()
        report = host.run("retained-citation-followup")
        self.assertEqual(report["observation_mode"], "retained-citation-followup")
        self.assertEqual({"ledger", "ci-job", "git-document"}, set(host.recovery_kinds()))
        self.assertTrue(all(w["status"] == "OBSERVED" for w in report["retained_citation_witnesses"].values()))
        self.assertNotIn("recovery_omitted_by_mode", report)
        self.assertNotIn("ci_owner_correlation", report)
        self.assertEqual(report["required_owner_unavailable"]["status"], "OBSERVED")


if __name__ == "__main__":
    unittest.main()
