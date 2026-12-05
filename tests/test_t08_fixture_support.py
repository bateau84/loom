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


if __name__ == "__main__":
    unittest.main()
