"""T08-H1 observational composition of the existing installed fixture.

No independent oracle, normalized projection, product verdict, new owner,
provider or ledger insertion. Outputs contain authorized raw source material;
retain locally for the Reviewer only. The scripted model is an engineering
driver, not a human or fresh-agent participant.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from urllib.parse import quote

REPOSITORY = "bateau84/loom"
BASE = "https://github.com/" + REPOSITORY
HEAD = "db4bb9331666edf7a9b75969a6ac04bd4160177c"
OTHER = "31e0ad1502a33c79d8960403fd2f6e3e7cd304de"
DOC = "fef94a3d239d468708c2e1637c7443cd706cebc2"
DOC_PATH = "docs/anchors/semantic-engineering.md"
QUESTION = "What do we know about manifest handoff race during rotation?"
B_QUESTION = "What is the remaining zeptosecond xenolith gyroscope decision?"


def dump(path: Path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


class Capture:
    """Preserve whole event slices and exact public text; never normalize."""

    def __init__(self, output: Path):
        self.output = output
        self.calls = output / "calls"
        self.calls.mkdir(mode=0o700)
        self.index = 0
        self.label = "setup"

    def note(self, event, **data):
        with (self.output / "operator.ndjson").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"event": event, "stage": self.label, **data}, ensure_ascii=False) + "\n")

    def begin(self, sid, job, audit_offset):
        self.index += 1
        name = f"{self.index:04d}"
        directory = self.calls / name
        directory.mkdir(mode=0o700)
        dump(directory / "invocation.json", {
            "stage": self.label, "session": sid, "job": job,
            "audit_offset": audit_offset,
        })
        return name

    def finish(self, name, rows, nested):
        directory = self.calls / name
        dump(directory / "events.json", rows)
        # Record rather than silently choose between missing/multiple calls.
        dump(directory / "nested-tool-events.json", nested)
        completed = [e for e in nested if e["data"].get("status") == "completed"]
        self.note("tool-observation", invocation=name, nested=len(nested), completed=len(completed))
        if len(nested) != 1 or len(completed) != 1:
            return None
        result = completed[0]["data"]["result"]
        content = result["content"]
        # The fixture's existing delivery projection concatenates text parts.
        # Preserve the original structured result too, including all parts.
        dump(directory / "tool-result.json", result)
        text = content if isinstance(content, str) else "\n".join(p["text"] for p in content if p["type"] == "text")
        raw = text.encode("utf-8")
        (directory / "public-output.utf8").write_bytes(raw)
        dump(directory / "serialization.json", {
            "sha256": hashlib.sha256(raw).hexdigest(), "utf8_bytes": len(raw),
            "content_is_string": isinstance(content, str),
        })
        try:
            marker = "\n\n## Complete machine-readable result\n\n    "
            value = json.loads(text.rsplit(marker, 1)[-1] if marker in text else text)["result"]
        except (ValueError, KeyError, TypeError) as error:
            self.note("public-result-parse-error", invocation=name, error=str(error))
            return None
        dump(directory / "public-result.json", value)
        return value


def known_commit(sha):
    return {"kind": "known", "ref": {"kind": "github", "locator": BASE + "/commit/" + sha}}


def document():
    return {"kind": "known", "ref": {
        "kind": "github", "locator": BASE + "/blob/" + DOC + "/" + DOC_PATH, "corpus_root": "",
    }}


def source(ref):
    return {"kind": "source", "ref": ref}


def pin_ref(record):
    return {"kind": "known", "ref": {"kind": "pin", "pin": record["record"]}}


def view(result):
    return (result or {}).get("view") or {}


def actions(result):
    return view(result).get("navigation", (result or {}).get("navigation", [])) or []


def offer(result, purpose, kind=None):
    return next((n for n in actions(result) if n["purpose"] == purpose and
                 (kind is None or n.get("target", {}).get("key", {}).get("kind") == kind)), None)


def composed_journey(root, report, capture, variant, producers, session, add, invoke, restart, set_permissions):
    a, b, c, noise = producers
    report["fixture_roles"] = {"A": a, "B": b, "C": c, "noise": noise}
    report["owner_inputs"] = {"repository": REPOSITORY, "ci_commit": HEAD,
                              "other_commit": OTHER, "document_commit": DOC, "document_path": DOC_PATH}
    capture.note("fixture-roles", **report["fixture_roles"])

    def stage(label):
        capture.label = label
        capture.note("stage")

    def record(sid, statement, semantic, kind="concern", **extra):
        return add(sid, statement, semantic, kind=kind, **extra)

    def history(sid, value, role="direct", **kwargs):
        return invoke(sid, role, "history", value, **kwargs)

    def discover(sid, question):
        return history(sid, {"operation": "discover", "question": question}, prompt=question)

    def follow(sid, action, label):
        capture.note("returned-action", label=label, session=sid, action=action)
        if action is None:
            return None
        return history(sid, action["input"])

    def rules(sid):
        # Same native recipient policy in each fixture, including the absent B
        # control. Deny one local source and one already-qualified B revision;
        # do not revoke C's independently admitted shared document.
        resource = "loom:evidence:inspect:session:" + b + ":view:engineering-history"
        endpoint = "/repos/" + REPOSITORY + "/git/commits/" + OTHER
        external = ("loom:evidence:external:github:" + REPOSITORY + ":GET:" +
                    quote(endpoint, safe="") + ":recipient:" + quote(sid, safe=""))
        return [{"action": "read", "resource": r, "effect": "deny"} for r in (resource, external)]

    # Ordinary registered producer path. Statements are explicitly synthetic
    # attributed judgments; they make no claim about the actual CI log or doc.
    stage("A-local-and-CI")
    anchor = record(a, "Manifest handoff race during rotation may cause duplicate publication.", {
        "subjects": [{"kind": "described", "description": "Manifest handoff race during rotation"}],
        "limitations": ["Installed incident causation is not established."],
        "open_questions": ["Does the installed publisher retry preserve one active publisher?"],
        "next_discriminating_check": "Trace the installed publisher retry and ownership transition.",
    })
    claim = {"kind": "claim", "claim": anchor["claims"][0]["id"]}
    record(a, "Manifest handoff race: later isolated retry retained one publisher.", {
        "subjects": [source(known_commit(HEAD))],
        "relations": [{"kind": "assesses", "target": claim, "scope": "Synthetic isolated A retry only"}],
        "checks": [{"proposition": "One active publisher", "subject": source(known_commit(HEAD)),
                    "result": "pass", "method": "Synthetic isolated authored check",
                    "coverage": "A only; not actual workflow verification"}],
    }, kind="assessment", verdict="pass")

    def seed_b():
        stage("B-denied-source")
        contrary = record(b, "Manifest handoff race: an earlier isolated retry left two publishers active.", {
            "subjects": [source(known_commit(OTHER))],
            "relations": [{"kind": "assesses", "target": claim, "scope": "Synthetic B retry only"}],
            "checks": [{"proposition": "One active publisher", "subject": source(known_commit(OTHER)),
                        "result": "fail", "method": "Synthetic B authored check", "coverage": "B only"}],
            "evidence": [{"ref": document(), "role": "citation"}],
            "limitations": ["Shared documentary citation is not proof of B failure."],
        }, kind="assessment", verdict="fail")
        exclusive = record(b, "Zeptosecond xenolith gyroscope decision requires an additional retry check.", {
            "subjects": [{"kind": "described", "description": "Zeptosecond xenolith gyroscope decision"}],
            "next_discriminating_check": "Reproduce the zeptosecond xenolith gyroscope retry.",
            "limitations": ["Only B has this attributed judgment."],
        })
        if variant == "denied-late":
            record(b, "Manifest handoff race during rotation duplicate publication duplicate publication.", {
                "relations": [{"kind": "challenges", "target": claim, "scope": "Synthetic B lexical competitor"}],
                "limitations": ["B-only additional material."],
            })
        return contrary, exclusive

    denied = variant != "permitted-only"
    b_records = seed_b() if variant == "denied-early" else None
    stage("C-independent-document")
    record(c, "Manifest handoff race: documentary assessment leaves the installed retry unresolved.", {
        "evidence": [{"ref": document(), "role": "citation"}],
        "relations": [{"kind": "addresses", "target": claim, "scope": "Partial documentary correction only"}],
        "limitations": ["The committed document is not proof of applicability or a successful installed retry."],
    }, kind="result")
    record(c, "Manifest handoff race: independent C observation remains unresolved.", {
        "subjects": [{"kind": "described", "description": "Manifest handoff race during rotation"}],
        "open_questions": ["Which ownership transition precedes duplication?"],
    })
    stage("unrelated-distractor")
    record(noise, "Unrelated fixture package cache cleanup.", {}, kind="result")
    if variant == "denied-late":
        b_records = seed_b()
    if denied:
        stage("C-dependent-on-B")
        record(c, "Manifest handoff race: interpretation dependent on B's prior retry.", {
            "evidence": [{"ref": pin_ref(b_records[0]), "role": "support"},
                         {"ref": document(), "role": "citation"}],
            "limitations": ["Depends on B; no independent claim about the shared document."],
        })
    stage("stop-and-reopen")
    restart()

    # Obtain the exclusive B page first, then the mixed page so its parent
    # remains the newest binding at the actual final-release barrier.
    sid = session("direct")
    report["revocation_recipient"] = sid
    stage("initial-B-only-question")
    old = discover(sid, B_QUESTION)
    stage("initial-authorized-question")
    before = discover(sid, QUESTION)
    reselect = offer(before, "reselect")
    stale_mixed = offer(before, "inspect")
    stale_b = offer(old, "inspect")
    revoked = False

    def revoke():
        nonlocal revoked
        set_permissions(sid, "direct", rules(sid))
        revoked = True

    if denied and view(before).get("selection"):
        stage("mixed-parent-revocation-during-final-release")
        history(sid, {"operation": "open-report", "handle": view(before)["selection"]}, final_action=revoke)
    elif denied:
        capture.note("mixed-parent-not-returned")
    if not revoked:
        stage("explicit-denial-before-fresh-selection")
        revoke()
    if denied:
        stage("old-returned-action-after-revocation")
        follow(sid, stale_mixed, "pre-revocation mixed-parent exact action")
        follow(sid, stale_b, "pre-revocation B-only exact action")
    stage("returned-reselection-after-denial")
    follow(sid, reselect, "fresh sufficient selection offer")
    stage("returned-B-reselection-after-denial")
    follow(sid, offer(old, "reselect"), "fresh exclusive B selection offer")

    # Matching independent question-led input, not a filtered old selection.
    # Keep the same admitted fixture, policy and question across variants.
    reader = session("direct")
    report["matched_recipient"] = reader
    set_permissions(reader, "direct", rules(reader))
    def pages(sid, first, label):
        current = first
        for _ in range(32):
            continuation = offer(current, "continue")
            if continuation is None:
                break
            current = follow(sid, continuation, label)
        capture.note("page-chain-stop", label=label, continuation_still_returned=offer(current, "continue") is not None)

    stage("matched-sufficient-fresh-question")
    pages(reader, discover(reader, QUESTION), "matched sufficient continuation")
    stage("matched-insufficient-fresh-question")
    pages(reader, discover(reader, B_QUESTION), "matched insufficient continuation")
    stage("foreign-recipient-action")
    follow(reader, stale_mixed, "old mixed parent action from different recipient")

    # Exercise the actual returned action inputs. Each source is selected by
    # a visible type, not a hidden contributor ID or synthesized handle.
    # Re-select before each independent action family to bound handle age.
    def find_action(question, purpose, kind=None):
        current = discover(reader, question)
        for _ in range(8):
            action = offer(current, purpose, kind)
            if action is not None:
                return action
            next_page = offer(current, "continue")
            if next_page is None:
                break
            current = follow(reader, next_page, "foundation continuation")
        capture.note("action-not-returned", purpose=purpose, target_kind=kind, question=question)
        return None

    stage("returned-comparison")
    pages(reader, follow(reader, find_action(QUESTION, "compare"), "comparison"), "comparison continuation")
    citations = []
    for kind in ("ledger", "ci-job", "git-document"):
        stage("returned-exact-" + kind)
        action = find_action(QUESTION, "inspect", kind)
        original = follow(reader, action, "named exact " + kind)
        if original is None:
            continue
        stage("returned-inverse-" + kind)
        follow(reader, offer(original, "expand"), "exact inverse")
        # One complete chain on the permitted control; on denied variants
        # exercise a first continuation without rerunning prior full owner
        # reconstruction qualification. All emitted fragments remain raw.
        stage("returned-fragments-" + kind)
        current = original
        bound = 256 if not denied else 1
        for _ in range(bound):
            continuation = offer(current, "continue")
            if continuation is None:
                break
            current = follow(reader, continuation, "exact continuation")
        capture.note("fragment-chain-stop", target_kind=kind, continuation_still_returned=offer(current, "continue") is not None)
        # Retrieve a fresh exact binding, not a potentially evicted offer.
        if not denied:
            stage("standalone-reference-" + kind)
            original = follow(reader, find_action(QUESTION, "inspect", kind), "fresh exact for reference")
            refs = (original or {}).get("record_references", [])
            if refs:
                statement = "Manifest handoff retained exact " + kind + " citation."
                capture.note("returned-record-reference", reference=refs[0], session=reader)
                result = invoke(reader, "direct", "record", {"operation": "add", "kind": "result",
                    "statement": statement, "semantic": {"version": 1,
                    "evidence": [{"ref": refs[0]["reference"], "role": "citation"}]}})
                if result is not None:
                    citations.append((kind, statement))
            else:
                capture.note("record-reference-not-returned", target_kind=kind)

    if citations:
        stage("restart-for-retained-references")
        restart()
        fresh = session("direct")
        set_permissions(fresh, "direct", rules(fresh))
        for kind, statement in citations:
            stage("retained-reference-recovery-" + kind)
            recovery = discover(fresh, statement)
            follow(fresh, offer(recovery, "inspect", kind), "fresh question returned original")

    if not denied:
        stage("optional-owner-disabled")
        (root / "disable-github").write_text("disabled")
        try:
            discover(reader, QUESTION)
        finally:
            (root / "disable-github").unlink()
    report["status"] = "OBSERVATION SEQUENCE FINISHED"
    report["observed_calls"] = capture.index
    report["acceptance"] = "NOT ASSESSED"
