import hashlib
import json
import os
import shutil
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
        self.pin = {"key": {"kind": "ci-job", "repo": {"host": "github.com", "repository_id": 1378151150}, "run": 47153775923, "attempt": 1, "job": 144422090856},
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
        call_id, message_id = "call-" + name, "msg-" + name
        for event in events:
            if event["type"] == "assertion":          # the product's own audit names the call and has a host time inside it
                event["at"] = time.time_ns() // 1_000_000
                event["data"].update(callID=call_id, messageID=message_id)
        self.dump(directory / "events.json", events)
        self.dump(directory / "nested-tool-events.json", [{"type": "tool-after", "at": time.time_ns() // 1_000_000, "data": {
            "tool": "loom_history", "sessionID": sid, "messageID": message_id, "id": call_id, "status": "completed", "result": {"content": "x"}}}])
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
            "git-document": {"key": {"kind": "git-document", "repo": repo, "root": "", "commit": "fef94a3d239d468708c2e1637c7443cd706cebc2",
                                     "path": "docs/anchors/semantic-engineering.md", "blob": "9f8394cf215fdedf19cb999e118cae823fd113e1"},
                             "revision": "blob", "representation": "git-blob"},
        }
        if "citation_ci_wrong_owner" in self.faults:          # a digest-consistent pin for another repository's CI job
            self.pins["ci-job"]["key"]["repo"] = {"host": "github.com", "repository_id": 1}
        if "citation_ci_wrong_job" in self.faults:
            self.pins["ci-job"]["key"]["job"] = 144422090857
        if "citation_document_wrong_blob" in self.faults:
            self.pins["git-document"]["key"]["blob"] = "e" * 40
        self.digests = {"ledger": "a" * 64, "ci-job": "d" * 64, "git-document": "c" * 64}
        self.fragments = 3
        self.producers = ("prod-a", "prod-b", "prod-c", "prod-noise")
        self.report = {}
        self.producer_count = 0
        self.claim_handles = {}
        self.abort_call = False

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
        """Mirror the runner: the stopped Store is snapshotted; a reopen snapshots it again."""
        stopped = self.capture.snapshot(self.root, label + "-stopped")
        self.restarts.append((label, review))
        if review:
            self.report["stopped_store"] = stopped
            return
        self.epoch += 1
        self.calls_at_restart = self.capture.index
        db = sqlite3.connect(self.store)
        if "restart_drops_row" in self.faults:
            db.execute("DELETE FROM ledger WHERE seq=(SELECT MAX(seq) FROM ledger)")
        if "restart_mutates_row" in self.faults:
            db.execute("UPDATE ledger SET data=data||' ' WHERE seq=(SELECT MAX(seq) FROM ledger)")
        db.commit()
        db.close()
        self.capture.snapshot(self.root, label + "-reopened")

    def insert(self, rid, sid, kind, data):
        db = sqlite3.connect(self.store)
        db.execute("INSERT INTO ledger(id,action_id,session_id,kind,data) VALUES(?,?,?,?,?)",
                   (rid, None, sid, kind, data))
        db.commit()
        db.close()

    def document_pin(self, commit=None):
        from installed_t08_observations import DOC, DOC_PATH
        repo_id = 1 if "producer_wrong_owner" in self.faults else 1378151150
        return {"key": {"kind": "git-document", "repo": {"host": "github.com", "repository_id": repo_id},
                        "root": "docs" if "producer_wrong_root" in self.faults else "",
                        "commit": commit or DOC, "path": DOC_PATH,
                        "blob": "e" * 40 if "producer_wrong_blob" in self.faults else "9f8394cf215fdedf19cb999e118cae823fd113e1"},
                "revision": "blob", "representation": "git-blob"}

    def producer(self, sid, value):
        """An ordinary registered producer write: persisted row (with its material dependencies) plus its acknowledgement."""
        self.producer_count += 1
        n = self.producer_count
        rid = f"row-{n}"
        statement = value["statement"]
        stored = statement + " (altered)" if ("producer_wrong_statement" in self.faults and n == 3) else statement
        actor = {"session_id": sid, "agent": "scripted"}
        semantic = value["semantic"]
        from installed_t08_observations import HEAD
        faults = self.faults
        evidence, required, relations, material = [], [], [], []
        for e in semantic.get("evidence", []):
            ref = e["ref"]
            if ref.get("kind") == "known" and ref["ref"].get("kind") == "github" and "/blob/" in ref["ref"].get("locator", ""):
                if ("producer_dependency_missing" in faults and n == 2):
                    continue
                pin = self.document_pin("1" * 40 if ("producer_wrong_document" in faults and n == 3) else None)
                evidence.append({"role": "citation", "stage": "cited", "strength": "reported", "actor": actor, "scope": "authored",
                                 "basis": [], "ref": {"state": "established", "pin": pin, "basis": [pin]}})
                required.append({"kind": "source", "pin": pin})
                material.append({"kind": "source", "pin": pin})
        # The persisted forms follow the product's retained grammar (src/semantic-meaning.ts): a subject or check subject is an
        # established reference; a prior-claim relation target and the claim dependency live inside the relation.
        def commit_ref(commit):
            pin = {"key": {"kind": "git-commit", "repo": {"host": "github.com", "repository_id": 1 if "producer_ci_wrong_repo" in faults else 1378151150},
                           "commit": commit},
                   "revision": "commit:" + commit, "representation": "owner-fields",
                   "resolution": {"kind": "github", "locator": "https://github.com/example/repo/commit/" + commit}}
            return {"state": "established", "pin": pin, "basis": [pin]}, pin
        subjects, checks = [], []
        if n == 2:
            commit = "0" * 40 if "producer_ci_subject_wrong_commit" in faults else HEAD
            ref, pin = commit_ref(commit)
            if "producer_ci_subject_missing" not in faults:
                subjects.append({"kind": "source", "ref": ref})
            for c in semantic.get("checks", []):
                if "producer_ci_check_missing" in faults:
                    continue
                checks.append({"proposition": c["proposition"], "subject": {"kind": "source", "ref": ref}, "method": c.get("method"),
                               "conditions": None, "criteria": None, "result": "fail" if "producer_ci_check_wrong_result" in faults else c["result"],
                               "coverage": c.get("coverage"), "basis": [], "strength": "reported"})
            if "producer_ci_material_missing" not in faults:
                required.append({"kind": "source", "pin": pin})
                material.append({"kind": "source", "pin": pin})
        for r in semantic.get("relations", []):
            target = r["target"]
            claim = self.claim_handles.get(target.get("handle")) if target.get("kind") == "returned" else target.get("claim")
            if claim is None or ("producer_relation_missing" in faults and n == 2):
                continue
            if "producer_relation_wrong_claim" in faults and n == 3:
                claim = {**claim, "record": {**claim["record"], "record_id": "some-other-record"}}
            kind = "challenges" if ("producer_relation_wrong_kind" in faults and n == 2) else r["kind"]
            declared = {"kind": "claim", "claim": claim}
            if "producer_relation_claim_not_a_relation_dependency" in faults and n == 3:
                relations.append({"kind": r["kind"], "target": {"kind": "prior-claim", "claim": claim}, "scope": r["scope"], "basis": [],
                                  "dependencies": {"required": list(material), "qualification": "identified"},
                                  "qualification": "author-reported; not independently established"})
                required.append(declared)                     # present somewhere recursive search would find it, but not where the product puts it
                continue
            if "producer_relation_wrong_target_kind" in faults and n == 2:
                relations.append({"kind": r["kind"], "target": {"kind": "claim", "claim": claim}, "scope": r["scope"], "basis": [],
                                  "dependencies": {"required": [declared, *material], "qualification": "identified"},
                                  "qualification": "author-reported; not independently established"})
                continue
            relations.append({"kind": kind, "target": {"kind": "prior-claim", "claim": claim}, "scope": r["scope"], "basis": [],
                              "dependencies": {"required": [declared, *material], "qualification": "identified"},
                              "qualification": "author-reported; not independently established"})
        raw = {"id": rid, "session_id": sid, "agent": "scripted", "kind": value["kind"],
               "data": {"statement": stored, "semantic_v1": {"version": 1, "statement": {
                   "scope": {"subjects": subjects, "conditions": None, "proposition": None}, "checks": checks,
                   "evidence": evidence, "relations": relations, "dependencies": {"required": required, "qualification": "identified"}}}}}
        data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
        if not ("producer_row_missing" in self.faults and n == 2):
            self.insert(rid, sid, value["kind"], data)
        key = {"kind": "ledger", "store_id": "store-a", "session_id": sid, "record_id": rid}
        revision = self.hashlib.sha256(data.encode()).hexdigest()
        if "producer_revision_mismatch" in self.faults and n == 4:
            revision = "0" * 64
        record = {"key": key, "revision": revision, "representation": "ledger-original"}
        claim = {"record": key, "revision": revision, "slot": 0}
        handle = self.handle(("claim", n))
        self.claim_handles[handle] = claim
        return {"format": "loom-semantic-record/v1", "record": record,
                "claims": [{"id": claim, "qualification": "authored", "scope": {}}],
                "navigation": [], "record_references": [
                    {"target": {"kind": "claim", "claim": claim},
                     "reference": {"kind": "returned", "target_kind": "claim", "handle": handle}}]}, []

    def record(self, sid, value):
        reference = ((value["semantic"].get("evidence") or [{}])[0].get("ref") or {})
        if "handle" not in reference:
            return self.producer(sid, value)
        epoch, payload = self.handles[reference["handle"]]
        kind = payload[1]
        pin = self.pins[kind]
        shown = {**pin, "revision": "tampered"} if ("ledger_wrong_pin" in self.faults and kind == "ledger") else pin
        actor = {"session_id": sid, "agent": "scripted"}
        evidence = {"role": "citation", "stage": "cited", "strength": "reported", "actor": actor, "scope": "authored",
                    "basis": [], "ref": {"state": "established", "pin": shown, "basis": [shown]}}
        required = [] if ("document_dependency_missing" in self.faults and kind == "git-document") else [{"kind": "source", "pin": pin}]
        rid = "cite-ledger" if ("duplicate_record_id" in self.faults and kind == "git-document") else f"cite-{kind}"
        raw = {"id": rid, "session_id": sid, "agent": "scripted", "kind": "result",
               "data": {"statement": value["statement"], "semantic_v1": {"version": 1, "statement": {
                   "evidence": [evidence], "dependencies": {"required": required}}}}}
        data = json.dumps(raw, sort_keys=True, separators=(",", ":"))
        missing = f"{kind.replace('git-document', 'document')}_write_missing" in self.faults
        if not missing:
            self.insert(rid, sid, "result", data)
            if "duplicate_row" in self.faults and kind == "git-document":
                self.insert(rid, sid, "result", data)
        key = {"kind": "ledger", "store_id": "store-a", "session_id": sid, "record_id": rid}
        revision = self.hashlib.sha256(data.encode()).hexdigest()
        if "document_ack_revision_mismatch" in self.faults and kind == "git-document":
            revision = "0" * 64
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
        if "read_appends_rows" in self.faults:   # ordinary reads that leave their own ledger rows between the writes
            self.read_rows = getattr(self, "read_rows", 0) + 1
            self.insert(f"read-{self.read_rows}", sid, "delivery-event", json.dumps({"id": f"read-{self.read_rows}", "kind": "delivery-event"}))
        if operation == "discover" and "scope" not in value:
            self.log.append(("discover-exploratory", sid))
            return self.foundation([self.action("inspect", self.pins[k], "inspect", ("original", k))
                                    for k in ("ledger", "ci-job", "git-document")]), events
        if operation == "discover":
            citation = self.citations.get(value["question"])
            self.log.append(("discover-recovery", sid, citation["kind"] if citation else None,
                             tuple(d["session_id"] for d in value["scope"]["domains"])))
            if "scope_unavailable" in self.faults:
                return self.failure("unavailable"), events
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
                if "release_without_delivery" in self.faults and self.epoch > 0:   # a release assertion, but no delivered result
                    events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [], "metadata": {"view_sha256": "c" * 64}}})
                    self.trace_attempt()
                    return self.failure("unavailable"), events
                for fault in ("ci_inspect_unavailable_after_attempt", "ci_inspect_unavailable_no_attempt", "ci_inspect_aborts"):
                    if fault in self.faults and self.epoch > 0:   # only the post-restart recovery inspection fails
                        events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [], "metadata": {}}})
                        if fault != "ci_inspect_unavailable_no_attempt":
                            self.trace_attempt()
                        self.abort_call = fault == "ci_inspect_aborts"
                        return self.failure("unavailable"), events
                self.trace_attempt()
            events.append({"type": "assertion", "data": {"sessionID": sid, "resources": [],
                                                        "metadata": {"view_sha256": "c" * 64}}})
            return self.original(kind), events
        if payload[0] == "fragment":
            return self.original(payload[1], payload[2]), events
        if payload[0] == "inverse":
            return self.inverse(payload[2]), events
        return self.failure(), events

    def trace_attempt(self):
        row = {"event": "gh-exec-attempt", "endpoint": "/repos/bateau84/loom/actions/jobs/144422090856",
               "pid": 1, "at_ns": time.time_ns()}
        with (self.output / "owner-io.ndjson").open("a") as stream:
            stream.write(json.dumps(row) + "\n")

    def invoke(self, sid, role, name, value, prompt=None, final_action=None, cancelled=False, permission_reply=None):
        index = self.capture.begin(sid, {"name": name, "role": role, "input": value}, 0)
        result, events = self.record(sid, value) if name == "record" else self.history(sid, value)
        text = "# Result\n\n## Complete machine-readable result\n\n    " + json.dumps({"result": result})
        call_id, message_id = f"call-{index}", f"msg-{index}"
        stamp = lambda: time.time_ns() // 1_000_000
        nested = [{"type": "tool-after", "at": stamp(), "data": {"tool": "loom_" + name, "sessionID": sid, "messageID": message_id, "id": call_id,
                                                               "status": "completed", "result": {"content": text}}}]
        if (name == "record" and "ledger_ack_missing" in self.faults and "exact ledger citation" in value.get("statement", "")) \
                or self.abort_call:
            nested = []
        if name == "history":
            digest = self.hashlib.sha256(text.encode("utf-8")).hexdigest()
            for event in events:
                if event.get("type") == "assertion":
                    event["at"], event["data"]["callID"], event["data"]["messageID"] = stamp(), call_id, message_id
                    if (event["data"].get("metadata") or {}).get("view_sha256") and "digest_mismatch" not in self.faults:
                        event["data"]["metadata"]["view_sha256"] = digest
            released = next((e for e in events if e.get("type") == "assertion" and (e["data"].get("metadata") or {}).get("view_sha256")), None)
            if released is not None:
                allow = {"sessionID": sid, "effect": "allow", "resources": [], "metadata": {
                    "purpose": "historical-engineering-evidence", "view_sha256": released["data"]["metadata"]["view_sha256"]}}
                if "window_only_native" not in self.faults:
                    allow["source"] = {"type": "tool", "messageID": message_id, "id": "call-other" if "native_wrong_call" in self.faults else call_id}
                named = {"type": "tool", "messageID": message_id, "id": call_id}
                digest_ok = allow["metadata"]["view_sha256"]
                def decision(effect, source, digest=digest_ok):
                    value = {"sessionID": sid, "effect": effect, "resources": [], "metadata": {"purpose": "historical-engineering-evidence", "view_sha256": digest}}
                    if source is not None:
                        value["source"] = source
                    return {"type": "permission-evaluate", "at": stamp(), "data": value}
                if "mixed_named_deny_unnamed_allow" in self.faults:
                    events += [decision("deny", named), decision("allow", None)]
                elif "mixed_named_ask_unnamed_allow" in self.faults:
                    events += [decision("ask", named), decision("allow", None)]
                elif "mixed_named_wrong_digest_allow_unnamed_right" in self.faults:
                    events += [decision("allow", named, "f" * 64), decision("allow", None)]
                else:
                    events.append({"type": "permission-evaluate", "at": stamp(), "data": allow})
            if "stale_assertion" in self.faults and released is not None:      # the same recipient, an earlier call's late event, inside the slice
                events.append({"type": "assertion", "at": time.time_ns() // 1_000_000 - 60_000, "data": {
                    "sessionID": sid, "callID": call_id, "messageID": message_id, "resources": [], "metadata": {"view_sha256": "e" * 64}}})
            if "wrong_call_assertion" in self.faults and released is not None:
                events.append({"type": "assertion", "at": stamp(), "data": {
                    "sessionID": sid, "callID": "call-earlier", "messageID": "msg-earlier", "resources": [], "metadata": {"view_sha256": "e" * 64}}})
            if "downstream_missing" not in self.faults and nested:
                delivered = text + (" " if "downstream_bytes_differ" in self.faults else "")
                events.append({"type": "provider-request", "at": stamp(), "data": {
                    "role": role, "headers": {"x-opencode-session-id": sid}, "prompt": [
                        {"role": "tool", "content": [{"type": "tool-result", "toolCallId": "call-other" if "downstream_other_call" in self.faults else call_id,
                                                      "toolName": "loom_history", "output": {"type": "text", "value": delivered}}]}]}})
        captured = self.capture.finish(index, events, nested)
        if self.abort_call:
            self.abort_call = False
            raise RuntimeError("No actual registered Loom history result")
        return captured

    def prepare(self):
        """Run the real producer phase through the ordinary callbacks, then stop as the runner does."""
        from installed_t08_observations import composed_journey

        def forbidden(*args, **kwargs):
            raise AssertionError("consumer callback during producer phase")

        def add(sid, statement, semantic, kind="concern", **extra):
            return self.invoke(sid, "reader", "record", {"operation": "add", "kind": kind, "statement": statement,
                                                         "semantic": {"version": 1, **semantic}, **extra})

        self.report = {}
        composed_journey(self.root, self.report, self.capture, "permitted-only", fixture_inputs("permitted-only"),
                         self.producers, forbidden, add, forbidden, self.restart, forbidden, forbidden)
        return self.report

    def run(self, mode, producers=None, prepare=True):
        from installed_t08_observations import composed_journey

        def forbidden(*args, **kwargs):
            raise AssertionError("producer or interrupt callback during resume")

        if prepare:
            self.prepare()
        # Resume as the runner does: the same report and Store, reopened and compared before any consumer.
        reopened = self.capture.snapshot(self.root, "ordinary-fixture-reopened")
        assert reopened == self.report["stopped_store"], "Reopened Store changed before consumer"
        config = {**fixture_inputs("permitted-only"), "observation_mode": mode}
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
        self.assertEqual(db.execute("SELECT COUNT(*) FROM ledger").fetchone()[0], 5 + 3)
        db.close()
        # The producer phase stops once; one restart and a fresh recipient follow, and only the CI citation is recovered.
        self.assertEqual(host.restarts, [("ordinary-fixture", True), ("retained-references", False)])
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
        allowed = {"call", "status", "stage", "recipient", "operation", "started_ns", "ended_ns", "slice", "terminal",
                   "audience_assertions", "owner_gate_refusals", "released_view", "native_decisions",
                   "owner_transport", "owner_transport_attempts", "owner_qualification", "budget_guard_cause", "reasons",
                   "delivery", "foreign_events", "terminal_cause", "event_inventory", "call_identity"}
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
        # Other observations survive; the unreadable transport is never read as zero attempts.
        self.assertEqual(result["status"], "PARTIAL")
        self.assertTrue(all(c["status"] == "PARTIAL" for c in result["calls"]))
        self.assertTrue(all(c["owner_transport"]["state"] == "TRACE-MISSING" for c in result["calls"]))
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
                # The failed recovery still leaves its own call-correlated private evidence.
                self.assertIn("ci_owner_correlation", report)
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


class FocusedSetupGateTests(unittest.TestCase):
    """R1-M01: five producers and three exact persisted citation writes are mandatory for focused CI."""

    MODE = "ci-citation-recovery"
    DEPENDENT = ("ci_inverse_followup", "ci_raw_comparison", "required_owner_unavailable")
    CITATION_FAULTS = ("ledger_write_missing", "document_write_missing", "ledger_ack_missing",
                       "document_dependency_missing", "ledger_wrong_pin", "document_ack_revision_mismatch",
                       "duplicate_row", "duplicate_record_id")
    MATERIAL_FAULTS = ("producer_dependency_missing", "producer_wrong_document", "producer_relation_missing", "producer_relation_wrong_claim",
                       "producer_relation_wrong_kind", "producer_relation_wrong_target_kind", "producer_relation_claim_not_a_relation_dependency",
                       "producer_ci_subject_missing", "producer_ci_subject_wrong_commit", "producer_ci_check_missing",
                       "producer_ci_check_wrong_result", "producer_ci_material_missing",
                       "producer_wrong_owner", "producer_wrong_blob", "producer_wrong_root", "producer_ci_wrong_repo")
    CITATION_IDENTITY_FAULTS = ("citation_ci_wrong_owner", "citation_ci_wrong_job", "citation_document_wrong_blob")
    PRODUCER_FAULTS = ("producer_row_missing", "producer_wrong_statement", "producer_revision_mismatch")
    RESTART_FAULTS = ("restart_drops_row", "restart_mutates_row")

    def host(self, *faults):
        return ScriptedHost(self, faults)

    def assert_not_eligible(self, host, report):
        # The defect: otherwise-good CI recovery was credited and raw-pending despite an incomplete setup.
        self.assertNotEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON",
                            "incomplete mixed setup must not leave CI raw comparison pending/eligible")
        self.assertNotEqual(report["status"], "OBSERVATION SEQUENCE FINISHED")
        self.assertEqual(host.recovery_kinds(), [], "focused CI recovery must not be credited or attempted")
        setup = report["focused_setup"]
        self.assertEqual(setup["status"], "INCOMPLETE")
        self.assertTrue(setup["reasons"])
        self.assertEqual(report["status"], "FOCUSED SETUP INCOMPLETE")
        self.assertEqual(report["acceptance"], "NOT ASSESSED")
        for name in self.DEPENDENT:
            self.assertEqual(report[name]["status"], "INCOMPLETE", name)
            self.assertIn("setup incomplete", report[name]["reason"])
        self.assertNotEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON")
        self.assertEqual(host.recovery_kinds(), [], "focused CI recovery must not be credited or attempted")
        retained = json.loads((host.output / "focused-setup.json").read_text())
        self.assertEqual(retained["status"], "INCOMPLETE")
        self.assertEqual(retained["reasons"], setup["reasons"])

    def test_complete_setup_binds_producers_citations_and_restart_from_persisted_evidence(self):
        host = self.host()
        report = host.run(self.MODE)
        setup = report["focused_setup"]
        self.assertEqual(setup["status"], "COMPLETE", setup)
        self.assertEqual(setup["contract"], "t08-h131-focused-setup/v1")
        self.assertEqual(len(setup["producers"]), 5)
        self.assertEqual([c["kind"] for c in setup["citations"]], ["ledger", "ci-job", "git-document"])
        self.assertTrue(setup["restart_preserved"])
        self.assertTrue(all(v == "PASS" for v in setup["checks"].values()), setup["checks"])
        ids = [p["record_id"] for p in setup["producers"]] + [c["record_id"] for c in setup["citations"]]
        self.assertEqual(len(set(ids)), 8)
        self.assertEqual(json.loads((host.output / "focused-setup.json").read_text()), setup)
        self.assertEqual(report["status"], "OBSERVATION SEQUENCE FINISHED")
        self.assertEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON")
        self.assertEqual(report["recovery_omitted_by_mode"], ["ledger", "git-document"])

    def test_missing_ledger_citation_with_otherwise_good_ci_is_not_eligible(self):
        host = self.host("ledger_write_missing")
        report = host.run(self.MODE)
        self.assert_not_eligible(host, report)
        self.assertTrue(any("ledger" in r for r in report["focused_setup"]["reasons"]))

    def test_missing_document_citation_with_otherwise_good_ci_is_not_eligible(self):
        host = self.host("document_write_missing")
        report = host.run(self.MODE)
        self.assert_not_eligible(host, report)
        self.assertTrue(any("git-document" in r for r in report["focused_setup"]["reasons"]))

    def test_every_missing_wrong_or_duplicate_citation_write_is_incomplete(self):
        for fault in self.CITATION_FAULTS:
            with self.subTest(fault=fault):
                host = self.host(fault)
                self.assert_not_eligible(host, host.run(self.MODE))

    def test_digest_consistent_citation_pins_of_another_owner_job_or_blob_are_not_credited(self):
        for fault in self.CITATION_IDENTITY_FAULTS:
            with self.subTest(fault=fault):
                host = self.host(fault)
                self.assert_not_eligible(host, host.run(self.MODE))

    def test_the_harness_owner_identities_equal_the_fixture_hosts_own_allowlist_and_the_authorized_jobs(self):
        """The bound owner/corpus/blob/CI identities are not a second source of truth: they are read from the host wrapper's source."""
        import re
        import installed_t08_observations as obs
        source = (Path(__file__).resolve().parent / "t05-host/server.ts").read_text()
        self.assertEqual(int(re.search(r"repoID=(\d+)", source).group(1)), obs.OWNER_REPOSITORY_ID)
        self.assertEqual(re.search(r'docBlob="([0-9a-f]{40})"', source).group(1), obs.DOC_BLOB)
        self.assertEqual(re.search(r'docCommit="([0-9a-f]{40})"', source).group(1), obs.DOC)
        self.assertEqual(re.search(r'docPath="([^"]+)"', source).group(1), obs.DOC_PATH)
        self.assertEqual(re.search(r'docRoot="([^"]*)"', source).group(1), obs.DOC_ROOT)
        found = {}
        for run, attempts in re.findall(r"\[(\d{8,}),new Map\(\[((?:\[\d+,\d+\],?)+)\]\)\]", source):
            for attempt, job in re.findall(r"\[(\d+),(\d+)\]", attempts):
                found[(int(run), int(attempt))] = int(job)
        self.assertEqual(found, obs.AUTHORIZED_CI_JOBS)

    def test_duplicate_record_identity_across_citations_is_named(self):
        host = self.host("duplicate_record_id")
        report = host.run(self.MODE)
        self.assertTrue(any("distinct" in r for r in report["focused_setup"]["reasons"]), report["focused_setup"])

    def test_incomplete_or_unbound_producer_setup_is_incomplete(self):
        for fault in self.PRODUCER_FAULTS:
            with self.subTest(fault=fault):
                host = self.host(fault)
                report = host.run(self.MODE)
                self.assert_not_eligible(host, report)
                self.assertTrue(any("producer" in r for r in report["focused_setup"]["reasons"]))

    def test_restart_must_preserve_every_persisted_row_before_recovery_is_credited(self):
        for fault in self.RESTART_FAULTS:
            with self.subTest(fault=fault):
                host = self.host(fault)
                report = host.run(self.MODE)
                self.assert_not_eligible(host, report)
                self.assertEqual(host.restarts[-1], ("retained-references", False))
                self.assertTrue(any("restart" in r for r in report["focused_setup"]["reasons"]))

    def test_partial_evidence_is_retained_when_one_write_is_missing(self):
        host = self.host("ledger_write_missing")
        report = host.run(self.MODE)
        witnesses = report["retained_citation_witnesses"]
        self.assertEqual(witnesses["ledger"]["status"], "INCOMPLETE")
        self.assertEqual(witnesses["ci-job"]["status"], "RECORDED; RECOVERY PENDING")
        self.assertEqual(witnesses["git-document"]["status"], "RECORDED; RECOVERY PENDING")
        for name in ("ledger-before-citation-ledger", "ledger-after-citation-ledger", "ledger-after-citation-ci-job",
                     "ledger-after-citation-git-document"):
            self.assertTrue((host.output / (name + ".json")).is_file(), name)
        self.assertEqual(sorted(p.name for p in host.capture.calls.iterdir()), [f"{i:04d}" for i in range(1, host.capture.index + 1)])
        self.assertEqual(report["recovery_omitted_by_mode"], ["ledger", "git-document"])

    def test_previous_retained_mode_is_not_gated_by_the_ci_focused_contract(self):
        host = self.host("ledger_write_missing")
        report = host.run("retained-citation-followup")
        self.assertNotIn("focused_setup", report)
        self.assertEqual(report["status"], "OBSERVATION SEQUENCE FINISHED")
        self.assertEqual(set(host.recovery_kinds()), {"ci-job", "git-document"})

    # -- independent recomputation from captured artifacts ----------------
    def good(self):
        from installed_t08_observations import verify_focused_setup
        host = self.host()
        host.run(self.MODE)
        self.assertEqual(verify_focused_setup(host.output, restarted=True)["status"], "COMPLETE")
        return host, verify_focused_setup

    def tampered(self, mutate):
        host, verify = self.good()
        copy = Path(host.tmp.name) / "tampered"
        shutil.copytree(host.output, copy)
        mutate(copy)
        return verify(copy, restarted=True)

    def edit_json(self, path, change):
        value = json.loads(path.read_text())
        change(value)
        path.write_text(json.dumps(value))

    def test_verifier_needs_only_captured_artifacts_not_a_self_attested_report(self):
        from installed_t08_observations import verify_focused_setup
        host = self.host()
        report = host.run(self.MODE)
        report["focused_setup"]["status"] = "COMPLETE"   # forged or stale self-attestation is irrelevant
        (host.output / "report.json").write_text(json.dumps(report))
        self.assertEqual(verify_focused_setup(host.output, restarted=True)["status"], "COMPLETE")
        (host.output / "calls" / "0003").rename(host.output / "calls" / "0003-gone")
        result = verify_focused_setup(host.output, restarted=True)
        self.assertEqual(result["status"], "INCOMPLETE")
        self.assertEqual(report["focused_setup"]["status"], "COMPLETE")

    def test_verifier_rejects_each_tampered_or_substituted_artifact(self):
        def drop_call(root):
            (root / "calls" / "0004").rename(root / "calls" / "0004-gone")

        def wrong_stage(root):
            self.edit_json(root / "calls" / "0003" / "invocation.json", lambda v: v.update(stage="elsewhere"))

        def swapped_session(root):
            sid = json.loads((root / "calls" / "0001" / "invocation.json").read_text())["session"]
            self.edit_json(root / "calls" / "0005" / "invocation.json", lambda v: v.update(session=sid))

        def statement_changed(root):
            self.edit_json(root / "calls" / "0002" / "invocation.json",
                           lambda v: v["job"]["input"].update(statement="Another statement."))

        def duplicate_stage(root):
            names = sorted(p.name for p in (root / "calls").iterdir())
            targets = [n for n in names if json.loads((root / "calls" / n / "invocation.json").read_text())["stage"]
                       == "standalone-reference-ci-job"]
            self.edit_json(root / "calls" / targets[0] / "invocation.json", lambda v: v.update(stage="standalone-reference-ledger"))

        def ack_removed(root):
            for p in (root / "calls").iterdir():
                inv = json.loads((p / "invocation.json").read_text())
                if inv["stage"] == "standalone-reference-git-document" and inv["job"]["name"] == "record":
                    (p / "public-result.json").unlink()

        def citation_row_removed(root):
            self.edit_json(root / "ledger-after-citation-ledger.json", lambda v: v["rows"].pop())

        def stale_store(root):
            self.edit_json(root / "ledger-retained-references-reopened.json", lambda v: v.update(store_id="store-old"))

        def restart_rows_changed(root):
            self.edit_json(root / "ledger-retained-references-reopened.json", lambda v: v["rows"].pop())

        def missing_snapshot(root):
            (root / "ledger-before-citation-ci-job.json").unlink()

        def rewrite(name, change):
            def go(root):
                path = root / name
                value = json.loads(path.read_text())
                change(value["rows"])
                value["rows_sha256"] = hashlib.sha256(json.dumps(value["rows"], ensure_ascii=False, sort_keys=True,
                                                                  separators=(",", ":")).encode("utf-8")).hexdigest()
                path.write_text(json.dumps(value))
            return go

        # A tamperer who also recomputes the snapshot digests is still caught by the cross-snapshot evidence.
        citation_row_removed_rehashed = rewrite("ledger-after-citation-ledger.json", lambda rows: rows.pop())
        stopped_rows_changed_rehashed = rewrite("ledger-retained-references-stopped.json", lambda rows: rows.pop(-4))
        reopened_row_dropped_rehashed = rewrite("ledger-retained-references-reopened.json", lambda rows: rows.pop())
        producer_row_swapped_rehashed = rewrite("ledger-ordinary-fixture-stopped.json", lambda rows: rows.__setitem__(0, {**rows[0], "id": "forged"}))

        def ack_other_store(root):
            self.edit_json(root / "calls" / "0002" / "public-result.json", lambda v: v["record"]["key"].update(store_id="store-elsewhere"))

        def both_restart_snapshots_lose_the_citations(root):
            for name in ("ledger-retained-references-stopped.json", "ledger-retained-references-reopened.json"):
                rewrite(name, lambda rows: rows.__delitem__(slice(-3, None)))(root)

        def snapshot_field_changed_without_rehash(root):
            for name in ("ledger-ordinary-fixture-stopped.json", "ledger-ordinary-fixture-reopened.json"):
                self.edit_json(root / name, lambda v: v["rows"][0].update(action_id="changed"))

        def second_write_for_one_kind(root):
            calls = sorted((root / "calls").iterdir())
            self.edit_json(calls[-1] / "invocation.json", lambda v: (v.update(stage="standalone-reference-ledger"), v["job"].update(name="record")))

        def citation_start_state_differs_from_previous_end(root):
            for name in ("ledger-before-citation-ci-job.json", "ledger-after-citation-ci-job.json"):
                rewrite(name, lambda rows: rows[0].update(kind="result"))(root)

        for mutate in (drop_call, wrong_stage, swapped_session, statement_changed, duplicate_stage, ack_removed,
                       citation_row_removed, stale_store, restart_rows_changed, missing_snapshot, citation_row_removed_rehashed,
                       stopped_rows_changed_rehashed, reopened_row_dropped_rehashed, producer_row_swapped_rehashed, ack_other_store,
                       both_restart_snapshots_lose_the_citations, snapshot_field_changed_without_rehash, second_write_for_one_kind,
                       citation_start_state_differs_from_previous_end):
            with self.subTest(mutation=mutate.__name__):
                result = self.tampered(mutate)
                self.assertEqual(result["status"], "INCOMPLETE", result)
                self.assertTrue(result["reasons"])

    def test_ordinary_reads_between_the_writes_may_append_their_own_rows(self):
        from installed_t08_observations import verify_focused_setup
        host = self.host("read_appends_rows")
        report = host.run(self.MODE)
        self.assertEqual(report["focused_setup"]["status"], "COMPLETE", report["focused_setup"]["reasons"])
        self.assertEqual(verify_focused_setup(host.output, restarted=True)["status"], "COMPLETE")
        db = sqlite3.connect(host.store)
        self.assertGreater(db.execute("SELECT COUNT(*) FROM ledger WHERE kind='delivery-event'").fetchone()[0], 0)
        db.close()

    def test_fixture_roles_supplied_by_the_resumed_run_must_match_the_captured_producers(self):
        from installed_t08_observations import verify_focused_setup
        host = self.host()
        host.run(self.MODE)
        roles = {"A": "prod-a", "C": "prod-c", "noise": "prod-noise"}
        self.assertEqual(verify_focused_setup(host.output, restarted=True, roles=roles)["status"], "COMPLETE")
        for wrong in ({**roles, "C": "prod-b"}, {**roles, "A": "prod-c", "C": "prod-a"}):
            with self.subTest(roles=wrong):
                self.assertEqual(verify_focused_setup(host.output, restarted=True, roles=wrong)["status"], "INCOMPLETE")

    def test_pre_restart_verification_does_not_require_restart_receipts(self):
        from installed_t08_observations import verify_focused_setup
        host = self.host()
        host.run(self.MODE)
        (host.output / "ledger-retained-references-reopened.json").unlink()
        self.assertEqual(verify_focused_setup(host.output, restarted=False)["status"], "COMPLETE")
        self.assertEqual(verify_focused_setup(host.output, restarted=True)["status"], "INCOMPLETE")


class OwnerFailureEvidenceTests(unittest.TestCase):
    """R1-M02: bounded private call-correlated evidence on failure paths as well as success."""

    MODE = "ci-citation-recovery"
    CALL_KEYS = {"call", "status", "stage", "recipient", "operation", "started_ns", "ended_ns", "slice", "terminal",
                 "audience_assertions", "owner_gate_refusals", "released_view", "native_decisions", "owner_transport",
                 "owner_transport_attempts", "owner_qualification", "budget_guard_cause", "reasons", "delivery", "foreign_events", "terminal_cause", "event_inventory", "call_identity"}

    def host(self, *faults):
        return ScriptedHost(self, faults)

    def evidence(self, host, report):
        value = report["ci_owner_correlation"]
        self.assertEqual(json.loads((host.output / "ci-owner-correlation.json").read_text()), value)
        for call in value["calls"]:
            self.assertLessEqual(set(call), self.CALL_KEYS)
        serialized = json.dumps(value)
        for private in ("sk1_", "direct-", "prod-", "github_pat", "\"input\"", "\"job\"", "/repos/", "Authorization"):
            self.assertNotIn(private, serialized)
        self.assertLess(len(serialized), 64 * 1024)
        return value

    def test_early_scope_unavailable_still_emits_call_evidence(self):
        host = self.host("scope_unavailable")
        report = host.run(self.MODE)
        self.assertEqual(report["retained_citation_witnesses"]["ci-job"]["status"], "INCOMPLETE")
        value = self.evidence(host, report)
        self.assertEqual(value["outcome"], "RECOVERY-INCOMPLETE")
        self.assertEqual(value["status"], "OBSERVED")
        (call,) = value["calls"]
        self.assertEqual(call["stage"], "retained-reference-recovery-ci-job")
        self.assertEqual(call["recipient"], "matched")
        self.assertEqual(call["operation"], "discover")
        self.assertEqual(call["terminal"], {"kind": "failure", "status": "unavailable"})
        self.assertEqual(call["owner_transport"], {"state": "OBSERVED", "attempts": 0, "endpoint_classes": {}, "attribution": "CALL-WINDOW-ONLY", "recipient_attribution": "UNKNOWN"})
        self.assertEqual(call["owner_transport_attempts"], 0)
        self.assertEqual(call["slice"]["owner_io"][0], call["slice"]["owner_io"][1])

    def test_failure_after_page_and_inspection_keeps_every_call_and_the_observed_attempt(self):
        host = self.host("ci_inspect_unavailable_after_attempt")
        report = host.run(self.MODE)
        self.assertEqual(report["retained_citation_witnesses"]["ci-job"]["status"], "INCOMPLETE")
        value = self.evidence(host, report)
        self.assertEqual(value["outcome"], "RECOVERY-INCOMPLETE")
        first, last = value["calls"]
        self.assertEqual((first["terminal"]["kind"], first["terminal"]["status"]), ("foundation", "available"))
        self.assertEqual(first["owner_transport"]["attempts"], 0)
        self.assertEqual((last["terminal"]["kind"], last["terminal"]["status"]), ("failure", "unavailable"))
        self.assertEqual(last["owner_transport"], {"state": "OBSERVED", "attempts": 1, "endpoint_classes": {"ci-job": 1}, "attribution": "CALL-WINDOW-ONLY", "recipient_attribution": "UNKNOWN"})
        self.assertEqual(last["audience_assertions"], 1)
        self.assertFalse(last["released_view"])

    def test_no_observed_attempt_is_distinct_from_a_missing_trace(self):
        host = self.host("ci_inspect_unavailable_no_attempt")
        value = self.evidence(host, host.run(self.MODE))
        last = value["calls"][-1]
        self.assertEqual(last["owner_transport"]["state"], "OBSERVED")
        self.assertEqual(last["owner_transport_attempts"], 0)
        self.assertEqual(value["transport_summary"]["trace"], "PRESENT")
        self.assertEqual(value["transport_summary"]["calls_with_attempts"], 0)

    def test_missing_empty_and_mismatched_traces_are_never_read_as_zero_attempts(self):
        from installed_t08_observations import owner_correlation
        trace = lambda host: host.output / "owner-io.ndjson"
        span = lambda host: (host.calls_at_restart + 1, host.capture.index, "direct-2")

        host = self.host("ci_inspect_unavailable_after_attempt")
        host.run(self.MODE)
        original = trace(host).read_bytes()
        self.assertTrue(original)

        trace(host).unlink()
        missing = owner_correlation(host.capture, *span(host))
        self.assertEqual(missing["status"], "PARTIAL")
        self.assertEqual(missing["transport_summary"]["trace"], "MISSING")
        for call in missing["calls"]:
            self.assertEqual(call["owner_transport"], {"state": "TRACE-MISSING"})
            self.assertNotIn("owner_transport_attempts", call)
            self.assertEqual(call["recipient"], "matched")
            self.assertIn("terminal", call)

        trace(host).write_bytes(b"")   # emptied after the fact: recorded offsets no longer fit
        truncated = owner_correlation(host.capture, *span(host))
        self.assertEqual(truncated["calls"][-1]["owner_transport"]["state"], "TRACE-MISMATCHED")
        self.assertNotIn("owner_transport_attempts", truncated["calls"][-1])

        trace(host).write_bytes(b"x" * len(original))   # same size, not the recorded stream
        garbage = owner_correlation(host.capture, *span(host))
        self.assertEqual(garbage["calls"][-1]["owner_transport"]["state"], "TRACE-MISMATCHED")

        trace(host).write_bytes(b"\n" + original)       # recorded offsets no longer start on a line boundary
        shifted = owner_correlation(host.capture, *span(host))
        self.assertEqual(shifted["calls"][-1]["owner_transport"]["state"], "TRACE-MISMATCHED")

        trace(host).write_bytes(original)
        self.assertEqual(owner_correlation(host.capture, *span(host))["calls"][-1]["owner_transport"]["attempts"], 1)

    def test_empty_trace_slice_is_zero_observed_attempts_but_an_emptied_trace_is_a_mismatch(self):
        from installed_t08_observations import trace_slice
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "owner-io.ndjson"
            self.assertEqual(trace_slice(trace, 0, 0)[0], "TRACE-MISSING")
            trace.write_bytes(b"")
            self.assertEqual(trace_slice(trace, 0, 0), ("OBSERVED", [], {}))
            self.assertEqual(trace_slice(trace, 5, 5)[0], "TRACE-MISMATCHED")
            row = b'{"event":"gh-exec-attempt","endpoint":"/repos/bateau84/loom"}\n'
            trace.write_bytes(row * 2)
            self.assertEqual(len(trace_slice(trace, len(row), 2 * len(row))[1]), 1)
            self.assertEqual(trace_slice(trace, len(row), len(row))[1], [])
            self.assertEqual(trace_slice(trace, 3, len(row))[0], "TRACE-MISMATCHED")
            self.assertEqual(trace_slice(trace, 0, len(row) - 1)[0], "TRACE-MISMATCHED")
            row_a = b'{"event":"gh-exec-attempt"}\n'
            trace.write_bytes(b"X" + row_a)   # a valid row, but the recorded start is not on a line boundary
            self.assertEqual(trace_slice(trace, 1, 1 + len(row_a))[0], "TRACE-MISMATCHED")
            trace.write_bytes(b'{"event":"something-else"}\n')
            self.assertEqual(trace_slice(trace, 0, 27)[0], "TRACE-MISMATCHED")

    def test_endpoint_classes_never_keep_paths_or_identifiers(self):
        from installed_t08_observations import endpoint_class
        for endpoint, expected in (("/repos/bateau84/loom", "repository"),
                                   ("/repos/bateau84/loom/actions/jobs/1", "ci-job"),
                                   ("/repos/bateau84/loom/actions/jobs/1/logs", "ci-job-logs"),
                                   ("/repos/bateau84/loom/actions/runs/9?x=1", "ci-run"),
                                   ("/repos/bateau84/loom/git/commits/abc", "commit"),
                                   ("/repos/bateau84/loom/contents/docs/a.md?ref=abc", "document"),
                                   ("/repos/bateau84/loom/pulls", "other"), ("/user", "other"), (None, "unclassified")):
            self.assertEqual(endpoint_class(endpoint), expected)

    def test_a_call_with_no_owner_traffic_is_zero_observed_attempts(self):
        host = self.host("scope_unavailable")
        host.run(self.MODE)
        from installed_t08_observations import owner_correlation
        value = owner_correlation(host.capture, host.calls_at_restart + 1, host.capture.index, "direct-2")
        self.assertEqual(value["calls"][0]["owner_transport"]["attempts"], 0)

    def test_call_with_missing_end_record_is_partial_and_keeps_its_start_slice(self):
        from installed_t08_observations import owner_correlation
        host = self.host()
        host.run(self.MODE)
        victim = host.calls_at_restart + 2
        (host.capture.calls / f"{victim:04d}" / "observation-end.json").unlink()
        value = owner_correlation(host.capture, host.calls_at_restart + 1, host.capture.index, "direct-2")
        self.assertEqual(value["status"], "PARTIAL")
        call = next(c for c in value["calls"] if c["call"] == victim)
        self.assertEqual(call["status"], "PARTIAL")
        self.assertIn("started_ns", call)
        self.assertNotIn("ended_ns", call)
        self.assertEqual(call["owner_transport"]["state"], "UNAVAILABLE")
        self.assertTrue(call["reasons"])
        self.assertEqual(sum(c["status"] == "OBSERVED" for c in value["calls"]), len(value["calls"]) - 1)

    def test_aborted_recovery_call_emits_partial_evidence_and_still_raises(self):
        host = self.host("ci_inspect_aborts")
        with self.assertRaises(RuntimeError):
            host.run(self.MODE)
        value = self.evidence(host, host.report)
        self.assertEqual(value["outcome"], "RECOVERY-ABORTED")
        self.assertEqual(value["error_type"], "RuntimeError")
        last = value["calls"][-1]
        self.assertEqual(last["terminal"]["state"], "NO-COMPLETED-RESULT")
        self.assertEqual(last["owner_transport"]["attempts"], 1)
        self.assertEqual(len(value["calls"]), 2)

    def test_normal_success_reports_outcome_terminals_and_unknown_internals(self):
        host = self.host()
        report = host.run(self.MODE)
        value = self.evidence(host, report)
        self.assertEqual((value["status"], value["outcome"]), ("OBSERVED", "RECOVERY-OBSERVED"))
        self.assertTrue(all(c["status"] == "OBSERVED" for c in value["calls"]))
        self.assertTrue(all(c["recipient"] == "matched" for c in value["calls"]))
        self.assertTrue(all("kind" in c["terminal"] for c in value["calls"]))
        self.assertTrue(all(c["owner_qualification"] == "UNKNOWN" and c["budget_guard_cause"] == "UNKNOWN"
                            for c in value["calls"]))
        self.assertEqual(value["unobserved"], {"owner_qualification_outcome": "UNKNOWN",
                                               "internal_budget_guard_cause": "UNKNOWN"})
        self.assertEqual(value["transport_summary"]["trace"], "PRESENT")
        self.assertTrue(value["transport_summary"]["calls_with_attempts"] >= 1)
        self.assertEqual(sum(c["owner_gate_refusals"] for c in value["calls"]), 1)
        self.assertEqual([c["call"] for c in value["calls"]], list(range(host.calls_at_restart + 1, host.capture.index + 1)))
        self.assertTrue(all(c["slice"]["events"] >= 0 for c in value["calls"]))

    def test_setup_failure_after_restart_has_no_recipient_calls_but_still_emits_a_record(self):
        host = self.host("restart_drops_row")
        report = host.run(self.MODE)
        value = self.evidence(host, report)
        self.assertEqual(value["status"], "UNAVAILABLE")
        self.assertEqual(value["calls"], [])
        self.assertEqual(value["outcome"], "NOT-ATTEMPTED")

    def test_previous_retained_mode_still_emits_no_owner_correlation(self):
        host = self.host("scope_unavailable")
        report = host.run("retained-citation-followup")
        self.assertNotIn("ci_owner_correlation", report)
        self.assertFalse((host.output / "ci-owner-correlation.json").exists())


def find_calls(root, stage, name=None, operation=None):
    found = []
    for path in sorted((Path(root) / "calls").iterdir()):
        inv = json.loads((path / "invocation.json").read_text())
        if inv["stage"] == stage and (name is None or inv["job"]["name"] == name) and \
                (operation is None or (inv["job"].get("input") or {}).get("operation") == operation):
            found.append(path)
    return found


def edit_file(path, change):
    value = json.loads(Path(path).read_text())
    change(value)
    Path(path).write_text(json.dumps(value))


class MaterialProvenanceTests(unittest.TestCase):
    """R1-M01 (H1.3.2): material producer dependencies and the actual inspection-to-write chain."""

    MODE = "ci-citation-recovery"

    def host(self, *faults):
        return ScriptedHost(self, faults)

    def not_eligible(self, host, report):
        self.assertNotEqual(report["ci_raw_comparison"]["status"], "PENDING REVIEWER RAW COMPARISON")
        self.assertEqual(report["focused_setup"]["status"], "INCOMPLETE")
        self.assertEqual(host.recovery_kinds(), [])

    def test_exact_setup_binds_the_material_producer_dependencies_to_the_original_inputs(self):
        host = self.host()
        report = host.run(self.MODE)
        producers = report["focused_setup"]["producers"]
        self.assertEqual(report["focused_setup"]["status"], "COMPLETE", report["focused_setup"]["reasons"])
        self.assertEqual([bool(p.get("materials")) for p in producers], [False, True, True, False, False])
        for index in (1, 2):
            materials = producers[index]["materials"]
            self.assertEqual(materials["document"]["commit"], __import__("installed_t08_observations").DOC)
            self.assertEqual(materials["claim"]["record"]["record_id"], producers[0]["record_id"])
        self.assertEqual([producers[1]["materials"]["relation"], producers[2]["materials"]["relation"]], ["assesses", "addresses"])

    def test_digest_consistent_rows_without_or_with_wrong_material_dependencies_are_not_credited(self):
        for fault in FocusedSetupGateTests.MATERIAL_FAULTS:
            with self.subTest(fault=fault):
                host = self.host(fault)
                self.not_eligible(host, host.run(self.MODE))

    def tamper(self, mutate):
        from installed_t08_observations import verify_focused_setup
        host = self.host()
        host.run(self.MODE)
        copy = Path(host.tmp.name) / "tampered"
        shutil.copytree(host.output, copy)
        mutate(copy)
        return verify_focused_setup(copy, restarted=True)

    def test_inputs_that_do_not_request_the_expected_composition_are_not_credited(self):
        def producer_without_document_request(root):
            edit_file(root / "calls/0002/invocation.json", lambda v: v["job"]["input"]["semantic"].pop("evidence"))

        def relation_to_another_reference(root):
            edit_file(root / "calls/0002/invocation.json", lambda v: v["job"]["input"]["semantic"]["relations"][0]["target"].update(handle="sk1_other"))

        def unexpected_document_in_a_plain_producer(root):
            document = json.loads((root / "calls/0003/invocation.json").read_text())["job"]["input"]["semantic"]["evidence"]
            edit_file(root / "calls/0005/invocation.json", lambda v: v["job"]["input"]["semantic"].update(evidence=document))

        for mutate in (producer_without_document_request, relation_to_another_reference, unexpected_document_in_a_plain_producer):
            with self.subTest(mutation=mutate.__name__):
                result = self.tamper(mutate)
                self.assertEqual(result["status"], "INCOMPLETE", result)

    def test_a_valid_original_from_the_wrong_inspection_call_or_target_is_not_credited(self):
        def inspection_input_not_offered(root):
            (call,) = find_calls(root, "focused-original-ledger", "history", "inspect")
            edit_file(call / "invocation.json", lambda v: v["job"]["input"].update(handle="sk1_never_returned"))

        def offered_target_differs_from_the_returned_original(root):
            first = find_calls(root, "focused-original-ledger", "history", "discover")[0]

            def change(value):
                for action in value["view"]["navigation"]:
                    if action["purpose"] == "inspect" and action["target"]["key"]["kind"] == "ledger":
                        action["target"] = {**action["target"], "revision": "f" * 64}
            edit_file(first / "public-result.json", change)

        def inspected_by_another_recipient(root):
            (call,) = find_calls(root, "focused-original-ledger", "history", "inspect")
            edit_file(call / "invocation.json", lambda v: v.update(session="direct-99"))

        def offered_only_after_the_inspection(root):
            first = find_calls(root, "focused-original-ledger", "history", "discover")[0]
            edit_file(first / "public-result.json", lambda v: v["view"].update(navigation=[]))

        def second_inspection(root):
            (call,) = find_calls(root, "focused-original-ledger", "history", "inspect")
            later = find_calls(root, "focused-original-ci-job", "history", "inspect")[0]
            edit_file(later / "invocation.json", lambda v: v.update(stage="focused-original-ledger"))

        for mutate in (inspection_input_not_offered, offered_target_differs_from_the_returned_original, inspected_by_another_recipient,
                       offered_only_after_the_inspection, second_inspection):
            with self.subTest(mutation=mutate.__name__):
                result = self.tamper(mutate)
                self.assertEqual(result["status"], "INCOMPLETE", result)
                self.assertTrue(result["reasons"])

    def test_a_write_that_does_not_use_the_exact_returned_reference_is_not_credited(self):
        def other_handle(root):
            (call,) = find_calls(root, "standalone-reference-ci-job", "record")
            edit_file(call / "invocation.json", lambda v: v["job"]["input"]["semantic"]["evidence"][0]["ref"].update(handle="sk1_other"))

        def extra_evidence(root):
            (call,) = find_calls(root, "standalone-reference-git-document", "record")
            edit_file(call / "invocation.json", lambda v: v["job"]["input"]["semantic"]["evidence"].append(v["job"]["input"]["semantic"]["evidence"][0]))

        def wrong_role(root):
            (call,) = find_calls(root, "standalone-reference-ledger", "record")
            edit_file(call / "invocation.json", lambda v: v["job"]["input"]["semantic"]["evidence"][0].update(role="support"))

        for mutate in (other_handle, extra_evidence, wrong_role):
            with self.subTest(mutation=mutate.__name__):
                result = self.tamper(mutate)
                self.assertEqual(result["status"], "INCOMPLETE", result)

    def test_the_chain_is_reported_for_each_citation(self):
        host = self.host()
        report = host.run(self.MODE)
        for citation in report["focused_setup"]["citations"]:
            self.assertLess(citation["offered_by_call"], citation["inspection_call"])
            self.assertLess(citation["inspection_call"], citation["call"])
            self.assertEqual(citation["write_reference"], "returned-source-reference")


class CallAttributionTests(unittest.TestCase):
    """R1-M02 (H1.3.2): exact call/recipient/time-window attribution and delivery separate from assertions."""

    MODE = "ci-citation-recovery"

    def host(self, *faults):
        return ScriptedHost(self, faults)

    def correlate(self, host, recipient="direct-2"):
        from installed_t08_observations import owner_correlation
        return owner_correlation(host.capture, host.calls_at_restart + 1, host.capture.index, recipient)

    def inspected(self, host, value):
        return next(c for c in value["calls"] if c.get("operation") == "inspect")

    def test_rows_outside_the_matched_call_window_are_not_attributed_to_it(self):
        host = self.host("ci_inspect_unavailable_after_attempt")
        host.run(self.MODE)
        trace = host.output / "owner-io.ndjson"
        rows = [json.loads(line) for line in trace.read_text().splitlines()]
        rows[-1]["at_ns"] -= 10 ** 10          # ten seconds before the call started; same digit count, same offsets
        trace.write_text("".join(json.dumps(r) + "\n" for r in rows))
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["owner_transport"]["state"], "TRACE-MISMATCHED")
        self.assertNotIn("owner_transport_attempts", call)
        self.assertEqual(call["owner_transport"]["rows_out_of_window"], 1)
        self.assertEqual(call["status"], "PARTIAL")

    def test_rows_without_a_time_are_not_attributable(self):
        from installed_t08_observations import trace_slice
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "t.ndjson"
            row = b'{"event":"gh-exec-attempt","endpoint":"/repos/bateau84/loom"}\n'
            trace.write_bytes(row)
            self.assertEqual(trace_slice(trace, 0, len(row), (0, 10))[0], "TRACE-MISMATCHED")
            good = json.dumps({"event": "gh-exec-attempt", "endpoint": "/repos/bateau84/loom", "at_ns": 5}).encode() + b"\n"
            trace.write_bytes(good)
            self.assertEqual(trace_slice(trace, 0, len(good), (0, 10))[0], "OBSERVED")
            self.assertEqual(trace_slice(trace, 0, len(good), (6, 10))[0], "TRACE-MISMATCHED")
            self.assertEqual(trace_slice(trace, 0, len(good), (0, 4))[0], "TRACE-MISMATCHED")

    def test_a_call_by_another_recipient_is_not_evidence_for_the_matched_recipient(self):
        host = self.host()
        host.run(self.MODE)
        value = self.correlate(host, recipient="someone-else")
        self.assertEqual(value["status"], "PARTIAL")
        for call in value["calls"]:
            self.assertEqual(call["recipient"], "other")
            for key in ("audience_assertions", "native_decisions", "delivery", "owner_gate_refusals", "owner_transport_attempts"):
                self.assertNotIn(key, call, key)
            self.assertEqual(call["owner_transport"]["state"], "UNATTRIBUTED")
            self.assertTrue(any("different session" in r for r in call["reasons"]))

    def test_events_of_other_sessions_are_counted_apart_never_as_this_calls(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        edit_file(victim / "events.json", lambda v: v.append({"type": "assertion", "data": {"sessionID": "direct-77", "resources": [],
                                                                                         "metadata": {"view_sha256": "d" * 64}}}))
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["foreign_events"], 1)
        self.assertEqual(call["audience_assertions"], 1)

    def test_delivery_requires_the_released_digest_native_allow_and_the_delivered_result(self):
        host = self.host()
        host.run(self.MODE)
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["delivery"]["state"], "DELIVERED-DOWNSTREAM-BOUND")
        self.assertTrue(call["delivery"]["native_allow_for_digest"])
        self.assertEqual(call["delivery"]["released_digest"], call["delivery"]["result_digest"])

    # -- R1-M02: current-call membership and downstream observation ---------------------------------------------------
    def delivered(self, *faults):
        host = self.host(*faults)
        host.run(self.MODE)
        return self.inspected(host, self.correlate(host)), host

    def test_a_late_same_recipient_event_from_outside_the_call_window_is_counted_apart_never_attributed(self):
        call, _ = self.delivered("stale_assertion")
        self.assertEqual(call["audience_assertions"], 1)
        self.assertEqual(call["event_inventory"]["outside_window"], 1)
        self.assertEqual(call["delivery"]["state"], "DELIVERED-DOWNSTREAM-BOUND")

    def test_a_same_recipient_assertion_naming_another_call_is_wrong_call_and_never_attributed(self):
        call, _ = self.delivered("wrong_call_assertion")
        self.assertEqual((call["audience_assertions"], call["event_inventory"]["wrong_call"]), (1, 1))
        self.assertEqual(call["delivery"]["released_digest"], call["delivery"]["result_digest"])

    def test_a_native_allow_naming_another_call_is_not_this_calls_allow(self):
        call, _ = self.delivered("native_wrong_call")
        self.assertFalse(call["delivery"]["native_allow_for_digest"])
        self.assertEqual(call["delivery"]["state"], "RELEASED-WITHOUT-NATIVE-ALLOW")
        self.assertEqual(call["event_inventory"]["wrong_call"], 1)

    def test_a_native_allow_that_names_no_call_is_reported_as_window_only(self):
        call, _ = self.delivered("window_only_native")
        self.assertEqual(call["delivery"]["native_correlation"], "WINDOW-ONLY")
        call, _ = self.delivered()
        self.assertEqual(call["delivery"]["native_correlation"], "CALL-ID")

    def test_assertion_allow_and_tool_output_without_downstream_observation_are_not_delivery(self):
        call, _ = self.delivered("downstream_missing")
        self.assertEqual(call["delivery"]["state"], "OUTPUT-DIGEST-BOUND-DOWNSTREAM-UNKNOWN")
        self.assertEqual(call["delivery"]["downstream"]["state"], "UNKNOWN")
        self.assertTrue(call["delivery"]["native_allow_for_digest"])
        self.assertEqual(call["delivery"]["released_digest"], call["delivery"]["result_digest"])

    def test_a_downstream_input_carrying_a_different_call_is_not_this_calls_delivery(self):
        call, _ = self.delivered("downstream_other_call")
        self.assertEqual(call["delivery"]["state"], "OUTPUT-DIGEST-BOUND-DOWNSTREAM-UNKNOWN")

    def test_downstream_bytes_that_differ_from_the_tool_output_are_a_mismatch_not_a_delivery(self):
        call, _ = self.delivered("downstream_bytes_differ")
        self.assertEqual(call["delivery"]["state"], "DOWNSTREAM-MISMATCH")
        self.assertFalse(call["delivery"]["downstream"]["matches_tool_output"])

    def test_the_genuine_downstream_receipt_binds_the_exact_utf8_bytes_of_the_current_call(self):
        call, host = self.delivered()
        downstream = call["delivery"]["downstream"]
        self.assertEqual(downstream["state"], "OBSERVED")
        self.assertEqual(downstream["digest"], call["delivery"]["result_digest"])
        self.assertTrue(downstream["matches_tool_output"])
        self.assertEqual(call["call_identity"], "OBSERVED")

    def test_without_an_observable_tool_identity_nothing_is_attributed_to_the_call(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        edit_file(victim / "nested-tool-events.json", lambda v: v.clear())
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["call_identity"], "UNKNOWN")
        self.assertEqual(call["audience_assertions"], 0)
        self.assertEqual(call["delivery"]["state"], "NO-DELIVERY")
        self.assertGreaterEqual(call["event_inventory"]["unattributed"], 1)

    def test_events_without_a_host_time_are_malformed_and_never_attributed(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        def strip(rows):
            for row in rows:
                row.pop("at", None)
        edit_file(victim / "events.json", strip)
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["audience_assertions"], 0)
        self.assertGreaterEqual(call["event_inventory"]["malformed"], 1)

    def test_a_window_only_native_allow_never_proves_authorization_even_when_the_same_bytes_reach_the_provider(self):
        call, _ = self.delivered("window_only_native")
        delivery = call["delivery"]
        self.assertEqual(delivery["downstream"]["state"], "OBSERVED")
        self.assertTrue(delivery["downstream"]["matches_tool_output"], "the very same bytes reached the provider")
        self.assertEqual(delivery["released_digest"], delivery["result_digest"])
        self.assertEqual(delivery["state"], "DOWNSTREAM-OBSERVED-AUTHORIZATION-UNKNOWN")
        self.assertNotEqual(delivery["state"], "DELIVERED-DOWNSTREAM-BOUND")
        self.assertEqual(delivery["facts"], {"audience_assertion": True, "native_allow": "WINDOW-ONLY", "completed_output_digest": delivery["result_digest"],
                                             "terminal_result": "SUCCESS", "downstream_delivery": "OBSERVED", "authorized_delivery": "UNKNOWN"})

    def test_a_source_naming_another_call_with_the_same_bytes_downstream_is_not_authorization(self):
        call, _ = self.delivered("native_wrong_call")
        self.assertEqual(call["delivery"]["facts"]["authorized_delivery"], "UNKNOWN")
        self.assertEqual(call["delivery"]["facts"]["native_allow"], "ABSENT")
        self.assertEqual(call["delivery"]["facts"]["downstream_delivery"], "OBSERVED")

    def test_the_genuine_proof_represents_every_fact_independently(self):
        call, _ = self.delivered()
        facts = call["delivery"]["facts"]
        self.assertEqual((facts["audience_assertion"], facts["native_allow"], facts["downstream_delivery"], facts["authorized_delivery"]),
                         (True, "CALL-ID", "OBSERVED", "PROVEN"))
        self.assertEqual(call["delivery"]["serialization"], "CONSISTENT")

    def test_the_completed_output_digest_is_recomputed_from_the_retained_bytes_not_taken_from_the_recorded_claim(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        recorded = json.loads((victim / "serialization.json").read_text())
        # The retained text changes while the recorded digest still equals the released one: only recomputation can see it.
        (victim / "public-output.utf8").write_bytes((victim / "public-output.utf8").read_bytes() + b" ")
        call = self.inspected(host, self.correlate(host))
        delivery = call["delivery"]
        self.assertEqual(delivery["released_digest"], recorded["sha256"])
        self.assertNotEqual(delivery["result_digest"], recorded["sha256"], "recomputed from the retained bytes")
        self.assertEqual(delivery["serialization"], "SERIALIZATION-MISMATCH")
        self.assertEqual(delivery["state"], "OUTPUT-SERIALIZATION-INCONSISTENT")
        self.assertEqual(delivery["facts"]["authorized_delivery"], "UNKNOWN")

    def test_a_retained_structured_result_that_does_not_serialize_to_the_retained_text_is_inconsistent(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        edit_file(victim / "tool-result.json", lambda v: v.update(content="different text"))
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["delivery"]["state"], "OUTPUT-SERIALIZATION-INCONSISTENT")

    # -- R2-M02: one native event must bind the call AND the digest; the combined fact needs everything -----------------------
    def facts(self, *faults):
        call, _ = self.delivered(*faults)
        return call["delivery"]["facts"], call["delivery"]

    def test_no_join_of_a_named_non_allow_or_wrong_digest_event_with_an_unnamed_allow(self):
        for fault in ("mixed_named_deny_unnamed_allow", "mixed_named_ask_unnamed_allow", "mixed_named_wrong_digest_allow_unnamed_right"):
            with self.subTest(fault=fault):
                facts, delivery = self.facts(fault)
                self.assertEqual(facts["authorized_delivery"], "UNKNOWN", "the facts, not just the display")
                self.assertEqual(facts["native_allow"], "WINDOW-ONLY", "only an unnamed allow exists for this digest")
                self.assertEqual(facts["downstream_delivery"], "OBSERVED")
                self.assertTrue(facts["audience_assertion"])
                self.assertEqual(facts["completed_output_digest"], delivery["released_digest"])
                self.assertEqual(delivery["state"], "DOWNSTREAM-OBSERVED-AUTHORIZATION-UNKNOWN")

    def test_the_combined_fact_needs_the_event_the_saved_bytes_and_the_matching_downstream_bytes_together(self):
        facts, delivery = self.facts()
        self.assertEqual((facts["native_allow"], facts["downstream_delivery"], facts["authorized_delivery"]), ("CALL-ID", "OBSERVED", "PROVEN"))
        self.assertEqual(delivery["serialization"], "CONSISTENT")
        for fault, expected_downstream in (("downstream_missing", "UNKNOWN"), ("downstream_other_call", "UNKNOWN"), ("downstream_bytes_differ", "MISMATCH")):
            with self.subTest(fault=fault):
                facts, delivery = self.facts(fault)
                self.assertEqual(facts["authorized_delivery"], "UNKNOWN", fault)
                self.assertEqual(facts["downstream_delivery"], expected_downstream, fault)
                self.assertEqual(facts["native_allow"], "CALL-ID", "the independent observation is preserved")
                self.assertTrue(facts["audience_assertion"])
                self.assertIsNotNone(facts["completed_output_digest"])

    def test_saved_bytes_that_are_not_internally_consistent_leave_the_combined_fact_unknown_in_the_facts(self):
        host = self.host()
        host.run(self.MODE)
        victim = next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect"))
        (victim / "public-output.utf8").write_bytes((victim / "public-output.utf8").read_bytes() + b" ")
        call = self.inspected(host, self.correlate(host))
        facts = call["delivery"]["facts"]
        self.assertEqual(facts["authorized_delivery"], "UNKNOWN")
        self.assertEqual(facts["native_allow"], "CALL-ID")
        self.assertEqual(facts["downstream_delivery"], "MISMATCH", "the downstream bytes no longer match the recomputed saved bytes")

    # -- R3: one decision-boundary matrix over EVERY component of the combined fact, one negative per cell plus the positive control ------
    def drop_file(self, name):
        def go(directory):
            (directory / name).unlink()
        return go

    def drop_assertion(self, directory):
        edit_file(directory / "events.json", lambda rows: rows.__setitem__(slice(None), [r for r in rows if r.get("type") != "assertion"]))

    def break_saved_bytes(self, directory):
        (directory / "public-output.utf8").write_bytes((directory / "public-output.utf8").read_bytes() + b" ")

    def cell(self, faults=(), mutate=None):
        host = self.host(*faults)
        host.run(self.MODE)
        if mutate is not None:
            mutate(next(c for c in find_calls(host.output, "retained-reference-recovery-ci-job", "history", "inspect")))
        call = self.inspected(host, self.correlate(host))
        return call["delivery"]

    def test_the_combined_delivery_matrix_every_missing_component_leaves_it_unknown_and_never_denies_observed_downstream_bytes(self):
        # (name, faults, mutate, expected verdict, expected facts subset, downstream bytes observed and matching?)
        matrix = [
            ("terminal result failed", ("release_without_delivery",), None, "DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN",
             {"audience_assertion": True, "native_allow": "CALL-ID", "downstream_delivery": "OBSERVED"}),
            ("terminal result absent", (), self.drop_file("public-result.json"), "DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN",
             {"audience_assertion": True, "native_allow": "CALL-ID", "downstream_delivery": "OBSERVED"}),
            ("no audience assertion", (), self.drop_assertion, "DOWNSTREAM-OBSERVED-PROOF-INCOMPLETE",
             {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "OBSERVED"}),
            ("native allow names no call", ("window_only_native",), None, "DOWNSTREAM-OBSERVED-AUTHORIZATION-UNKNOWN",
             {"audience_assertion": True, "native_allow": "WINDOW-ONLY", "downstream_delivery": "OBSERVED"}),
            ("mixed events", ("mixed_named_deny_unnamed_allow",), None, "DOWNSTREAM-OBSERVED-AUTHORIZATION-UNKNOWN",
             {"audience_assertion": True, "native_allow": "WINDOW-ONLY", "downstream_delivery": "OBSERVED"}),
            ("saved bytes not internally consistent", (), self.break_saved_bytes, "OUTPUT-SERIALIZATION-INCONSISTENT",
             {"audience_assertion": True, "native_allow": "CALL-ID", "downstream_delivery": "MISMATCH"}),
            ("downstream bytes absent", ("downstream_missing",), None, "OUTPUT-DIGEST-BOUND-DOWNSTREAM-UNKNOWN",
             {"audience_assertion": True, "native_allow": "CALL-ID", "downstream_delivery": "UNKNOWN"}),
            ("downstream bytes differ", ("downstream_bytes_differ",), None, "DOWNSTREAM-MISMATCH",
             {"audience_assertion": True, "native_allow": "CALL-ID", "downstream_delivery": "MISMATCH"}),
        ]
        for name, faults, mutate, verdict, facts in matrix:
            with self.subTest(cell=name):
                delivery = self.cell(faults, mutate)
                self.assertEqual(delivery["facts"]["authorized_delivery"], "UNKNOWN", name)
                self.assertEqual(delivery["state"], verdict, name)
                for key, value in facts.items():
                    self.assertEqual(delivery["facts"][key], value, f"{name}: {key}")
                self.assertTrue(delivery["missing_proof"], name)
        positive = self.cell()
        self.assertEqual(positive["facts"]["authorized_delivery"], "PROVEN", "positive control")
        self.assertEqual(positive["state"], "DELIVERED-DOWNSTREAM-BOUND")
        self.assertEqual(positive["missing_proof"], [])
        self.assertEqual(positive["facts"]["terminal_result"], "SUCCESS")

    def test_observed_downstream_bytes_that_differ_are_a_mismatch_and_never_no_delivery_even_without_an_audience_assertion(self):
        """R3-3 follow-up: a missing audience assertion and downstream bytes that were OBSERVED and differ are two independent facts. The
        observed mismatch takes precedence over the no-observation verdict; the combined authorization stays UNKNOWN and every fact stays."""
        for name, faults, mutate, verdict, facts in (
            ("no assertion, downstream bytes differ", ("downstream_bytes_differ",), self.drop_assertion, "DOWNSTREAM-MISMATCH",
             {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "MISMATCH", "terminal_result": "SUCCESS"}),
            ("no assertion, terminal failed, downstream bytes differ", ("release_without_delivery", "downstream_bytes_differ"), self.drop_assertion,
             "DOWNSTREAM-MISMATCH", {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "MISMATCH", "terminal_result": "FAILED"}),
            # ordinary no-observation controls: nothing was observed downstream, so there is nothing to contradict
            ("no assertion, downstream bytes absent", ("downstream_missing",), self.drop_assertion, "NO-DELIVERY",
             {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "UNKNOWN", "terminal_result": "SUCCESS"}),
            ("no assertion, downstream input carries another call", ("downstream_other_call",), self.drop_assertion, "NO-DELIVERY",
             {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "UNKNOWN", "terminal_result": "SUCCESS"}),
            # observed and matching: unchanged
            ("no assertion, downstream bytes match", (), self.drop_assertion, "DOWNSTREAM-OBSERVED-PROOF-INCOMPLETE",
             {"audience_assertion": False, "native_allow": "ABSENT", "downstream_delivery": "OBSERVED", "terminal_result": "SUCCESS"}),
        ):
            with self.subTest(cell=name):
                delivery = self.cell(faults, mutate)
                self.assertEqual(delivery["facts"]["authorized_delivery"], "UNKNOWN", name)
                self.assertEqual(delivery["state"], verdict, name)
                for key, value in facts.items():
                    self.assertEqual(delivery["facts"][key], value, f"{name}: {key}")
                self.assertIn("audience-assertion", delivery["missing_proof"], name)
                self.assertIsNotNone(delivery["facts"]["completed_output_digest"], name)
                if facts["downstream_delivery"] == "MISMATCH":
                    self.assertEqual(delivery["downstream"]["state"], "OBSERVED", name)
                    self.assertFalse(delivery["downstream"]["matches_tool_output"], name)
                    self.assertIn("downstream-bytes", delivery["missing_proof"], name)
        positive = self.cell()
        self.assertEqual((positive["facts"]["authorized_delivery"], positive["state"], positive["missing_proof"]), ("PROVEN", "DELIVERED-DOWNSTREAM-BOUND", []))

    def test_the_terminal_result_is_its_own_independent_fact(self):
        for name, faults, mutate, expected in (("failed", ("release_without_delivery",), None, "FAILED"), ("absent", (), self.drop_file("public-result.json"), "ABSENT"),
                                               ("success", (), None, "SUCCESS")):
            with self.subTest(name=name):
                self.assertEqual(self.cell(faults, mutate)["facts"]["terminal_result"], expected)

    def test_an_apparent_release_without_a_delivered_result_is_not_delivery(self):
        host = self.host("release_without_delivery")
        host.run(self.MODE)
        call = self.inspected(host, self.correlate(host))
        # the downstream bytes of that failure result WERE observed and match the saved bytes: the verdict must not deny them,
        # and must not call the combined delivery proven either (the terminal result is a failure)
        self.assertEqual(call["delivery"]["state"], "DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN")
        self.assertEqual(call["delivery"]["facts"]["downstream_delivery"], "OBSERVED")
        self.assertEqual(call["delivery"]["facts"]["authorized_delivery"], "UNKNOWN")
        self.assertEqual(call["terminal"]["kind"], "failure")
        self.assertEqual(call["terminal_cause"], "UNKNOWN")

    def test_a_release_digest_that_is_not_the_delivered_bytes_is_not_delivery(self):
        host = self.host("digest_mismatch")
        host.run(self.MODE)
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["delivery"]["state"], "RELEASED-DIGEST-MISMATCH")

    def test_no_assertion_means_no_authorized_delivery_claim_but_the_observed_bytes_are_not_denied(self):
        host = self.host("ci_inspect_unavailable_no_attempt")
        host.run(self.MODE)
        call = self.inspected(host, self.correlate(host))
        self.assertEqual(call["delivery"]["facts"]["authorized_delivery"], "UNKNOWN")
        self.assertFalse(call["delivery"]["facts"]["audience_assertion"])
        self.assertEqual(call["delivery"]["facts"]["downstream_delivery"], "OBSERVED", "the (failure) result's bytes did reach the provider")
        self.assertIn(call["delivery"]["state"], ("DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN", "DOWNSTREAM-OBSERVED-PROOF-INCOMPLETE"))
        self.assertEqual(call["owner_transport"]["attribution"], "CALL-WINDOW-ONLY")
        self.assertEqual(call["owner_transport"]["recipient_attribution"], "UNKNOWN")

    def test_a_matched_call_reports_window_only_transport_attribution(self):
        host = self.host()
        host.run(self.MODE)
        for call in self.correlate(host)["calls"]:
            self.assertEqual(call["owner_transport"]["attribution"], "CALL-WINDOW-ONLY")
            self.assertEqual(call["owner_transport"]["recipient_attribution"], "UNKNOWN")


class FakeHost:
    def __init__(self):
        self.closed = False

    def close(self):
        self.closed = True


class PreflightRunnerTests(unittest.TestCase):
    """The credential-free preflight phase of the runner: the real launch path with fakes for the host, namespace and mount."""

    def setUp(self):
        import types
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.repo = root / "snapshot" / "repo"
        self.repo.mkdir(parents=True)
        for name in ("opencode", "bun"):
            (root / name).write_bytes(name.encode())
        self.args = types.SimpleNamespace(repository=self.repo, opencode=root / "opencode", bun=root / "bun", plugin=root / "plugin",
                                          artifact=root / "pack.tgz", report_directory=root / "out", expect_head="a" * 40,
                                          expect_plugin_version="0.0.0", t08_variant="permitted-only", t08_phase="preflight",
                                          t08_inputs=None, t08_authority_confirmed=False)
        self.booted = []
        self.hosts = []
        self.executed = []

    NETWORK = {"interfaces": ["lo"], "routes": 0, "external_connect": {"refused": True, "errno": 101},
               "loopback_connect": {"refused": True, "errno": 111}}
    TOOLS = {"node": {"exit": 0, "version": "v22.23.5", "sha256": "1" * 64}, "bun": {"exit": 0, "version": "1.4.2", "sha256": "2" * 64},
             "opencode": {"exit": 0, "version": "2.4.2", "sha256": "3" * 64}}
    ACTIVATION = {"tool_calls": 1, "completions": 1, "core_answered": True, "status": "completed", "public_format": "loom-semantic-history/v1",
                  "public_failure": True, "result_utf8_bytes": 178}

    def probes(self, **override):
        import errno
        value = {"identity": lambda: {"pid": 1, "euid": 0, "egid": 0, "groups": []},
                 "write_probe": lambda path: {"refused": True, "errno": errno.EROFS},
                 "mounts": lambda: "36 25 0:31 / %s ro,relatime - overlay x ro\n" % self.repo.parent,
                 "candidate": lambda args, repo: {"source_head": "a" * 40, "runtime_files_checked": 3, "runtime_sha256": {"a": "b"}},
                 "environ": {"PATH": "/usr/bin", "HOME": "/x"},
                 "network": lambda: dict(self.NETWORK), "loopback": lambda: None,
                 "versions": lambda args: self.executed.append("versions") or {k: dict(v) for k, v in self.TOOLS.items()}}
        value.update(override)
        return value

    def boot(self, fail=None):
        def boot(args, root, output):
            self.booted.append(root)
            if fail:
                raise RuntimeError(fail)
            host = FakeHost()
            self.hosts.append(host)
            return {"host": host, "opencode_version": "2.4.2", "plugin_active": True, "location_identity": True, "plugin_version": "0.0.0",
                    "core_activation": dict(self.ACTIVATION)}
        return boot

    def run_it(self, boot=None, **probes):
        from installed_t05_journey import run_preflight
        return run_preflight(self.args, boot or self.boot(), **self.probes(**probes))

    def receipt(self):
        return json.loads((self.args.report_directory / "preflight.json").read_text())

    def test_a_pass_receipt_records_identity_read_only_enforcement_and_the_real_host_boot(self):
        result = self.run_it()
        self.assertEqual(result["status"], "PASS")
        receipt = self.receipt()
        self.assertEqual(receipt["format"], "loom-t08-preflight/v1")
        self.assertEqual(receipt["namespace"], {"pid": 1, "euid": 0, "egid": 0, "groups": []})
        self.assertEqual((receipt["read_only"]["mount_options"], receipt["read_only"]["write_probe"]["refused"]), (["ro", "relatime"], True))
        self.assertEqual(receipt["host"]["opencode_version"], "2.4.2")
        self.assertTrue(receipt["host"]["plugin_active"] and receipt["host"]["location_identity"])
        self.assertEqual(receipt["host"]["opencode_sha256"], hashlib.sha256(b"opencode").hexdigest())
        self.assertEqual(receipt["host"]["bun_sha256"], hashlib.sha256(b"bun").hexdigest())
        self.assertFalse(receipt["credentials"]["GH_TOKEN_present"])
        self.assertTrue(self.hosts[0].closed)

    def test_the_phase_creates_no_fixture_attempt_or_producer_evidence(self):
        self.run_it()
        names = {p.name for p in self.args.report_directory.iterdir()}
        for forbidden in ("fixture", "calls", "report.json", "fixture-ready.json", "operator.ndjson", "owner-io.ndjson", "prepared.json"):
            self.assertNotIn(forbidden, names)

    def test_credentials_in_the_environment_refuse_before_anything_boots(self):
        for key in ("GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN"):
            with self.subTest(key=key):
                with self.assertRaises(RuntimeError):
                    self.run_it(environ={"PATH": "/usr/bin", key: "github_pat_" + "x" * 30})
                self.assertEqual(self.booted, [])
                self.assertFalse(self.args.report_directory.exists())

    def test_inputs_or_authority_flags_that_belong_to_the_fixture_phases_are_refused(self):
        self.args.t08_inputs = Path("/tmp/inputs.json")
        with self.assertRaises(RuntimeError):
            self.run_it()
        self.args.t08_inputs, self.args.t08_authority_confirmed = None, True
        with self.assertRaises(RuntimeError):
            self.run_it()
        self.assertEqual(self.booted, [])

    def test_each_failed_check_is_recorded_and_fails_the_phase(self):
        import errno
        cases = {"not pid 1": {"identity": lambda: {"pid": 4242, "euid": 0, "egid": 0, "groups": []}},
                 "not root": {"identity": lambda: {"pid": 1, "euid": 1000, "egid": 1000, "groups": []}},
                 "write succeeded": {"write_probe": lambda path: {"refused": False, "errno": None}},
                 "wrong errno": {"write_probe": lambda path: {"refused": True, "errno": errno.EACCES}},
                 "mount rw": {"mounts": lambda: "36 25 0:31 / %s rw,relatime - overlay x rw\n" % self.repo.parent},
                 "mount missing": {"mounts": lambda: ""},
                 "wrong candidate": {"candidate": lambda args, repo: {"source_head": "b" * 40, "runtime_files_checked": 3, "runtime_sha256": {}}}}
        for name, probes in cases.items():
            with self.subTest(name=name):
                shutil.rmtree(self.args.report_directory, ignore_errors=True)
                with self.assertRaises(RuntimeError):
                    self.run_it(**probes)
                receipt = self.receipt()
                self.assertEqual(receipt["status"], "FAIL")
                self.assertTrue(receipt["reasons"])

    def test_a_host_that_does_not_boot_fails_and_leaves_nothing_running(self):
        with self.assertRaises(RuntimeError):
            self.run_it(boot=self.boot(fail="plugin never became active"))
        self.assertEqual(self.receipt()["status"], "FAIL")
        self.assertIn("plugin never became active", " ".join(self.receipt()["reasons"]))

    def test_a_host_that_boots_without_the_plugin_or_location_identity_fails(self):
        def weak(args, root, output):
            host = FakeHost()
            self.hosts.append(host)
            return {"host": host, "opencode_version": "2.4.2", "plugin_active": True, "location_identity": False, "plugin_version": "0.0.0"}
        with self.assertRaises(RuntimeError):
            self.run_it(boot=weak)
        self.assertTrue(self.hosts[0].closed)

    def test_a_pass_receipt_records_the_core_activation_and_the_network_evidence(self):
        self.run_it()
        receipt = self.receipt()
        self.assertEqual(receipt["core_activation"], self.ACTIVATION)
        self.assertEqual(receipt["network"], self.NETWORK)

    def test_a_host_whose_wrapper_is_active_but_whose_core_never_answered_fails(self):
        for name, change in {"no completion": {"completions": 0, "core_answered": False}, "wrong format": {"public_format": None, "core_answered": False},
                             "two calls": {"tool_calls": 2}, "errored": {"status": "error"}}.items():
            with self.subTest(name=name):
                shutil.rmtree(self.args.report_directory, ignore_errors=True)
                def inert(args, root, output, change=change):
                    host = FakeHost()
                    self.hosts.append(host)
                    return {"host": host, "opencode_version": "2.4.2", "plugin_active": True, "location_identity": True, "plugin_version": "0.0.0",
                            "core_activation": {**self.ACTIVATION, **change}}
                with self.assertRaises(RuntimeError):
                    self.run_it(boot=inert)
                self.assertIn("core did not answer", " ".join(self.receipt()["reasons"]))

    def test_the_old_probe_shaped_boot_without_any_core_evidence_fails(self):
        def probe_shaped(args, root, output):
            host = FakeHost()
            self.hosts.append(host)
            return {"host": host, "opencode_version": "2.4.2", "plugin_active": True, "location_identity": True, "plugin_version": "0.0.0"}
        with self.assertRaises(RuntimeError):
            self.run_it(boot=probe_shaped)
        self.assertIn("core did not answer", " ".join(self.receipt()["reasons"]))

    def test_a_namespace_with_more_than_private_loopback_fails_before_the_host_boots(self):
        cases = {"extra interface": {**self.NETWORK, "interfaces": ["eth0", "lo"]}, "a route": {**self.NETWORK, "routes": 1},
                 "external connect succeeded": {**self.NETWORK, "external_connect": {"refused": False, "errno": None}},
                 "refused for another reason": {**self.NETWORK, "external_connect": {"refused": True, "errno": 111}},
                 "loopback unusable": {**self.NETWORK, "loopback_connect": {"refused": True, "errno": 101}}}
        for name, seen in cases.items():
            with self.subTest(name=name):
                shutil.rmtree(self.args.report_directory, ignore_errors=True)
                with self.assertRaises(RuntimeError):
                    self.run_it(network=lambda seen=seen: seen)
                self.assertEqual(self.receipt()["status"], "FAIL")

    def test_no_snapshot_tool_runs_and_no_host_boots_unless_identity_mount_and_network_were_proven_first(self):
        import errno
        cases = {"not pid 1": {"identity": lambda: {"pid": 77, "euid": 0, "egid": 0, "groups": []}},
                 "mount rw": {"mounts": lambda: "36 25 0:31 / %s rw,relatime - overlay x rw\n" % self.repo.parent},
                 "write succeeded": {"write_probe": lambda path: {"refused": False, "errno": None}},
                 "wider network": {"network": lambda: {**self.NETWORK, "interfaces": ["eth0", "lo"]}},
                 "external reachable": {"network": lambda: {**self.NETWORK, "external_connect": {"refused": False, "errno": None}}}}
        for name, probes in cases.items():
            with self.subTest(name=name):
                shutil.rmtree(self.args.report_directory, ignore_errors=True)
                self.executed.clear()
                with self.assertRaises(RuntimeError):
                    self.run_it(**probes)
                self.assertEqual(self.executed, [], "no snapshot tool was executed")
                self.assertEqual(self.booted, [], "the host was not started")
                self.assertIn("no snapshot tool and no host was started", " ".join(self.receipt()["reasons"]))

    def test_the_tool_versions_are_executed_inside_the_namespace_and_recorded(self):
        self.run_it()
        self.assertEqual(self.executed, ["versions"])
        self.assertEqual(self.receipt()["tools"], self.TOOLS)
        shutil.rmtree(self.args.report_directory)
        with self.assertRaises(RuntimeError):
            self.run_it(versions=lambda args: {**self.TOOLS, "bun": {**self.TOOLS["bun"], "exit": 127}})
        self.assertIn("could not report its version", " ".join(self.receipt()["reasons"]))

    def test_the_real_version_runner_gives_each_tool_the_private_writable_state_the_host_binary_needs(self):
        """Found by the real unprivileged run: the host binary exits 1 on `--version` without a writable HOME and state directories."""
        from installed_t05_journey import preflight_tool_versions
        root = Path(self.tmp.name)
        script = ("#!/bin/sh\n[ -d \"$HOME\" ] && [ -w \"$HOME\" ] && [ -d \"$XDG_STATE_HOME\" ] && [ -w \"$XDG_STATE_HOME\" ] || exit 1\n"
                  "echo 'tool 9.9.9'\n")
        for name in ("node", "bun", "opencode"):
            (root / name).write_text(script)
            (root / name).chmod(0o755)
        self.args.node = root / "node"
        self.args.report_directory.mkdir(parents=True)
        found = preflight_tool_versions(self.args)
        self.assertEqual({k: (v["exit"], v["version"]) for k, v in found.items()}, {k: (0, "tool 9.9.9") for k in ("node", "bun", "opencode")})
        self.assertTrue(all(len(v["sha256"]) == 64 for v in found.values()))
        self.assertTrue((self.args.report_directory / "scratch/tools-env/home").is_dir())

    def test_the_real_network_probe_reads_the_kernel_tables_and_makes_one_local_refusal(self):
        from installed_t05_journey import preflight_network
        tmp = Path(self.tmp.name) / "net"
        tmp.mkdir()
        (tmp / "dev").write_text("Inter-|   Receive\n face |bytes\n    lo: 0 0\n  eth0: 0 0\n")
        (tmp / "route").write_text("Iface\tDestination\n")
        attempts = []
        value = preflight_network(connect=lambda address: attempts.append(address) or {"refused": True, "errno": 101}, proc=tmp)
        self.assertEqual((value["interfaces"], value["routes"]), (["eth0", "lo"], 0))
        self.assertEqual(attempts[0], ("192.0.2.1", 9))

    def test_mount_option_parsing_names_the_exact_mountpoint(self):
        from installed_t05_journey import mount_options
        text = ("36 25 0:31 / /srv/snap ro,relatime shared:1 - ext4 /dev/x rw\n37 25 0:32 / /srv/snap2 rw,relatime - ext4 /dev/y rw\n"
                "38 25 0:33 / /srv/snap\\040x ro - ext4 /dev/z ro\n")
        self.assertEqual(mount_options(text, "/srv/snap"), ["ro", "relatime"])
        self.assertEqual(mount_options(text, "/srv/snap2"), ["rw", "relatime"])
        self.assertEqual(mount_options(text, "/srv/snap x"), ["ro"])
        self.assertIsNone(mount_options(text, "/srv"))

    def test_run_dispatches_the_preflight_phase_before_any_fixture_machinery(self):
        import installed_t05_journey as journey
        seen = []
        original = journey.run_preflight
        journey.run_preflight = lambda args, *a, **k: seen.append(args)
        self.addCleanup(setattr, journey, "run_preflight", original)
        journey.run(self.args)
        self.assertEqual(seen, [self.args])


if __name__ == "__main__":
    unittest.main()
