"""T08-H1 observational composition of the existing installed fixture.

No independent oracle, normalized projection, product verdict, new owner,
provider or ledger insertion. Outputs contain authorized raw source material;
retain locally for the Reviewer only. The scripted model is an engineering
driver, not a human or fresh-agent participant.
"""
from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path
from urllib.parse import quote
from t08_fixture_support import OBSERVATION_MODES, ledger_snapshot

REPOSITORY = "bateau84/loom"
BASE = "https://github.com/" + REPOSITORY
HEAD = "db4bb9331666edf7a9b75969a6ac04bd4160177c"
OTHER = "31e0ad1502a33c79d8960403fd2f6e3e7cd304de"
DOC = "fef94a3d239d468708c2e1637c7443cd706cebc2"
DOC_PATH = "docs/anchors/semantic-engineering.md"


def dump(path: Path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


class Capture:
    """Preserve whole event slices and exact public text; never normalize."""

    def __init__(self, output: Path, resume=False):
        self.output = output
        self.calls = output / "calls"
        if resume:
            names = sorted(p.name for p in self.calls.iterdir())
            if names != [f"{i:04d}" for i in range(1, len(names)+1)]:
                raise RuntimeError("Stopped producer observation inventory is not contiguous")
            self.index = len(names)
        else:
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
            "owner_io_offset": self.owner_io_offset(), "started_ns": time.time_ns(),
        })
        return name

    def owner_io_offset(self):
        trace = self.output / "owner-io.ndjson"
        return trace.stat().st_size if trace.exists() else 0

    def snapshot(self, root, label, *, include_rows=False):
        prepared = json.loads((root / "prepared.json").read_text())
        path = Path(prepared["path"]).resolve(strict=True)
        if not path.is_relative_to(root.resolve()):
            raise RuntimeError("Diagnostic Store is not within private fixture")
        result = ledger_snapshot(path)
        result["store_id"] = prepared["storeID"]
        dump(self.output / ("ledger-" + label + ".json"), result)
        self.note("ledger-snapshot", label=label, rows=len(result["rows"]), rows_sha256=result["rows_sha256"])
        if include_rows:
            return result
        return {"store_id": prepared["storeID"], "rows_sha256": result["rows_sha256"], "rows": len(result["rows"])}

    def finish(self, name, rows, nested):
        directory = self.calls / name
        dump(directory / "events.json", rows)
        dump(directory / "observation-end.json", {"owner_io_offset": self.owner_io_offset(), "ended_ns": time.time_ns()})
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


def offer(result, purpose, kind=None, *, target_pin=None):
    return next((n for n in actions(result) if n["purpose"] == purpose and
                 (kind is None or n.get("target", {}).get("key", {}).get("kind") == kind) and
                 (target_pin is None or n.get("target") == target_pin)), None)


def returned_pages(first, follow, on_cycle, on_bound=lambda _: None):
    """Initial page plus at most seven actual returned continuations."""
    current = first
    seen = set()
    for page in range(8):
        yield current
        next_page = offer(current, "continue")
        if next_page is None:
            break
        if page == 7:
            on_bound(next_page)
            break
        exact = json.dumps(next_page["input"], sort_keys=True)
        if exact in seen:
            on_cycle(next_page)
            break
        seen.add(exact)
        current = follow(next_page)


def find_returned_action(first, purpose, kind, follow, on_cycle, *, target_pin=None):
    for current in returned_pages(first, follow, on_cycle):
        action = offer(current, purpose, kind, target_pin=target_pin)
        if action is not None:
            return action
    return None


class IncompleteWitness(ValueError):
    """Missing or contradictory evidence, not a product acceptance verdict."""


def complete_pin(pin):
    if not isinstance(pin, dict) or set(pin) != {"key", "revision", "representation"}:
        return False
    key = pin["key"]
    if not isinstance(key, dict) or not isinstance(pin["revision"], str) or not pin["revision"]:
        return False
    shape = {
        "ledger": ({"kind", "store_id", "session_id", "record_id"}, "ledger-original"),
        "ci-job": ({"kind", "repo", "run", "attempt", "job"}, "owner-original"),
        "git-document": ({"kind", "repo", "root", "commit", "path", "blob"}, "git-blob"),
    }.get(key.get("kind"))
    if shape is None or set(key) != shape[0] or pin["representation"] != shape[1]:
        return False
    if key["kind"] == "ledger":
        return all(isinstance(key[k], str) and key[k] for k in ("store_id", "session_id", "record_id"))
    repo = key["repo"]
    return (isinstance(repo, dict) and set(repo) == {"host", "repository_id"} and
            repo["host"] == "github.com" and type(repo["repository_id"]) is int and repo["repository_id"] > 0 and
            (all(type(key[k]) is int and key[k] > 0 for k in ("run", "attempt", "job")) if key["kind"] == "ci-job"
             else isinstance(key["root"], str) and all(isinstance(key[k], str) and key[k] for k in ("commit", "path", "blob"))))


def original_identity(original, action):
    result = original or {}
    representation = result.get("representation") or {}
    pin = representation.get("pin")
    digest = representation.get("representation_sha256")
    if (result.get("format") != "loom-semantic-history/v1" or result.get("kind") != "original" or
            result.get("status") != "available" or (result.get("fragment") or {}).get("from") != 0 or
            not complete_pin(pin) or not action or action.get("purpose") != "inspect" or action.get("target") != pin or
            not isinstance(digest, str) or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest) or
            (pin["key"]["kind"] == "ledger" and digest != pin["revision"])):
        raise IncompleteWitness("opened original lacks the exact returned pin or representation digest")
    return {"pin": pin, "representation_sha256": digest}


def citation_reference(original, action):
    identity = original_identity(original, action)
    references = [r for r in original.get("record_references", [])
                  if r.get("target") == {"kind": "source", "pin": identity["pin"]} and
                  r.get("reference", {}).get("kind") == "returned" and
                  r["reference"].get("target_kind") == "source" and r["reference"].get("handle")]
    if len(references) != 1:
        raise IncompleteWitness("no unique returned source reference for the opened original")
    return identity, references[0]


def cites(evidence, pin, actor, *, persisted=False):
    # Only the internal owner resolution is absent from the public pin.
    # Compare complete structured pins; do not use a locator or title.
    def public(p):
        return {k: v for k, v in p.items() if k != "resolution"} if persisted else p

    for e in evidence:
        ref = e.get("ref", {})
        if (e.get("role") == "citation" and e.get("stage") == "cited" and e.get("actor") == actor and
                ref.get("state") == "established" and public(ref.get("pin", {})) == pin and
                any(public(p) == pin for p in ref.get("basis", []))):
            return True
    return False


def requires_source(statement, pin):
    """The persisted statement's required dependencies name this exact public pin.

    The owner-only resolution field is not part of the public pin. A claim,
    local or otherwise differently typed dependency cannot satisfy this check.
    """
    required = (statement.get("dependencies") or {}).get("required")
    return isinstance(required, list) and any(
        isinstance(d, dict) and d.get("kind") == "source" and isinstance(d.get("pin"), dict) and
        {k: v for k, v in d["pin"].items() if k != "resolution"} == pin for d in required)


def bind_citation(ack, before, after, sid, statement, identity):
    """Bind the actual acknowledgement to one newly appended canonical row."""
    try:
        record = (ack or {}).get("record")
        if (not ack or ack.get("format") != "loom-semantic-record/v1" or not complete_pin(record) or
                record["key"]["kind"] != "ledger" or record["key"]["session_id"] != sid or
                not isinstance(ack.get("navigation"), list) or not isinstance(ack.get("record_references"), list)):
            raise IncompleteWitness("missing complete ordinary recording acknowledgement")
        claim = {"record": record["key"], "revision": record["revision"], "slot": 0}
        claims = ack.get("claims", [])
        if (len(claims) != 1 or claims[0].get("id") != claim or claims[0].get("qualification") != "authored" or
                not isinstance(claims[0].get("scope"), dict)):
            raise IncompleteWitness("acknowledgement lacks its authored claim identity")
        if (before["store_id"] != record["key"]["store_id"] or after["store_id"] != before["store_id"] or
                len(after["rows"]) != len(before["rows"]) + 1 or after["rows"][:-1] != before["rows"]):
            raise IncompleteWitness("ordinary citation did not preserve rows and append exactly once")
        row = after["rows"][-1]
        raw = json.loads(row["data"])
        actor = {"session_id": sid, "agent": raw["agent"]}
        if (row["id"] != record["key"]["record_id"] or row["session_id"] != sid or row["kind"] != "result" or
                raw["id"] != row["id"] or raw["session_id"] != sid or raw["kind"] != "result" or
                hashlib.sha256(row["data"].encode("utf-8")).hexdigest() != record["revision"] or
                raw["data"]["statement"] != statement or raw["data"]["semantic_v1"]["version"] != 1 or
                not cites(raw["data"]["semantic_v1"]["statement"]["evidence"], identity["pin"], actor, persisted=True)):
            raise IncompleteWitness("persisted acknowledged citation does not bind the exact evidence pin")
        if not requires_source(raw["data"]["semantic_v1"]["statement"], identity["pin"]):
            raise IncompleteWitness("persisted acknowledged citation does not require the exact established source pin")
        return {"record": record, "claim": claim, "actor": actor, "statement": statement, "source": identity}
    except (KeyError, TypeError, AttributeError, json.JSONDecodeError) as error:
        raise IncompleteWitness("incomplete persisted citation or acknowledgement fields") from error


def citation_question(citation, producer_sessions):
    # Include eligible producer contexts for transitive ledger dependencies.
    # No cited source locator, answer record ID or old handle enters the request.
    sessions = dict.fromkeys((citation["actor"]["session_id"], *producer_sessions))
    return {"operation": "discover", "question": citation["statement"], "limit": 1,
            "scope": {"kind": "domains", "domains": [{"kind": "session", "session_id": sid} for sid in sessions]}}


def find_citation_action(first, citation, follow, on_cycle, on_incomplete):
    """Prove citation provenance before using an exact offer in its returned chain."""
    source = citation["source"]["pin"]
    if not complete_pin(source):
        on_incomplete("incomplete cited pin")
        return None
    provenance = False
    binding = None
    for result in returned_pages(first, follow, on_cycle,
                                 lambda _: on_incomplete("citation continuation bound reached")):
        page = view(result)
        if ((result or {}).get("format") != "loom-semantic-history/v1" or result.get("kind") != "foundation" or
                result.get("status") != "available" or page.get("format") != "loom-decision-foundation/v1" or
                page.get("question") != citation["statement"] or page.get("scope_label") != "requested local Sessions" or
                not page.get("as_of") or not page.get("selection")):
            on_incomplete("fresh citation foundation unavailable or not bound to the requested question/scope")
            return None
        current = tuple(page.get(k) for k in ("question", "scope_label", "as_of", "historical_or_current", "subject"))
        if binding is not None and current != binding:
            on_incomplete("citation continuation changed selection context")
            return None
        binding = current
        continuation = offer(result, "continue")
        if ((continuation is None and page.get("next") is not None) or
                (continuation is not None and (continuation["input"].get("operation") != "continue" or
                 continuation["input"].get("handle") != page.get("next")))):
            on_incomplete("citation continuation is not the returned page continuation")
            return None
        for p in page.get("propositions", []):
            if p.get("id") != citation["claim"]:
                continue
            if (p.get("text") != citation["statement"] or p.get("meaning") != "authored" or
                    p.get("attribution") != citation["actor"] or not cites(p.get("evidence", []), source, citation["actor"])):
                on_incomplete("acknowledged claim lacks the exact newly recorded citation dependency")
                return None
            provenance = True
        if provenance:
            action = offer(result, "inspect", target_pin=source)
            if action is not None:
                return action
    on_incomplete("exact citation inspection not returned" if provenance else "newly acknowledged citation provenance not returned")
    return None


def verify_citation_original(original, action, citation):
    if original_identity(original, action) != citation["source"]:
        raise IncompleteWitness("recovered original differs from the cited pin or representation digest")

def read_call(capture, index, recipient):
    """Read one completed call's own start/end slice of the preserved evidence."""
    directory = capture.calls / f"{index:04d}"
    start = json.loads((directory / "invocation.json").read_text(encoding="utf-8"))
    end = json.loads((directory / "observation-end.json").read_text(encoding="utf-8"))
    events = json.loads((directory / "events.json").read_text(encoding="utf-8"))
    trace = capture.output / "owner-io.ndjson"
    if start.get("session") != recipient:
        raise IncompleteWitness("owner-loss call was not made by the matched recipient")
    if not trace.exists():
        raise IncompleteWitness("owner I/O trace unavailable; absence of transport cannot be observed")
    raw = trace.read_bytes()[start["owner_io_offset"]:end["owner_io_offset"]]
    attempts = [json.loads(line) for line in raw.decode("utf-8").splitlines() if line]
    mine = [e["data"] for e in events if e.get("type") == "assertion" and e["data"].get("sessionID") == recipient]
    # The fixture's own gate audits each refusal caused by the disable-github
    # control. Count only those whose host timestamp lies inside this call.
    low, high = start["started_ns"] // 1_000_000, end["ended_ns"] // 1_000_000
    gate = [e for e in events if e.get("type") == "owner-gate-refused" and (e.get("data") or {}).get("control") == "disable-github"
            and type(e.get("at")) is int and low <= e["at"] <= high]
    return {"call": index, "job": start.get("job"), "started_ns": start["started_ns"], "ended_ns": end["ended_ns"],
            "audience_assertions": len(mine), "owner_gate_refusals": len(gate),
            "released_view": any((a.get("metadata") or {}).get("view_sha256") for a in mine),
            "owner_transport_attempts": len(attempts)}


def observed_boundary(call, delivered):
    """Name where the call stopped from its own correlated events, not from its status."""
    if delivered:
        return "delivered"
    if call["owner_transport_attempts"]:
        return "owner-transport-attempted"
    if call["audience_assertions"]:
        return "refused-after-audience-assertion-before-owner-transport"
    return "refused-before-audience-assertion"


# What the passive probe can and cannot see on the genuine installed transport.
UNOBSERVED_OWNER_INTERNALS = (
    "owner qualification and guard stages inside the product",
    "per-attempt transport exit status and byte counts (the probe execs the real CLI)",
    "attribution of a transport attempt beyond the call's own start/end trace window",
)


def owner_correlation(capture, first, last, recipient):
    """Private call-correlated counts only; never infer what was not observed.

    Each call keeps its own slice of the existing owner trace, audience
    assertions and the fixture gate's own audit. Observed transport attempts,
    native audience assertions and the fixture guard's refusals stay separate
    counters. No handle, argument, body, identity, environment or credential is
    copied. A call whose slice cannot be read is UNAVAILABLE, not zero.
    """
    calls = []
    for index in range(first, last + 1):
        try:
            call = read_call(capture, index, recipient)
            operation = (call["job"].get("input") or {}).get("operation")
        except (IncompleteWitness, OSError, ValueError, KeyError, AttributeError) as error:
            calls.append({"call": index, "status": "UNAVAILABLE", "reason": str(error)})
            continue
        calls.append({"call": index, "status": "OBSERVED", "operation": operation,
                      "started_ns": call["started_ns"], "ended_ns": call["ended_ns"],
                      "audience_assertions": call["audience_assertions"],
                      "owner_gate_refusals": call["owner_gate_refusals"],
                      "released_view": call["released_view"],
                      "owner_transport_attempts": call["owner_transport_attempts"]})
    observed = sum(c["status"] == "OBSERVED" for c in calls)
    status = "UNAVAILABLE" if not observed else "OBSERVED" if observed == len(calls) else "PARTIAL"
    return {"status": status, "calls": calls, "not_observed": list(UNOBSERVED_OWNER_INTERNALS),
            "counters": {"owner_transport_attempts": "observed gh exec attempts for existing repository endpoints",
                         "owner_gate_refusals": "fixture guard outcomes for the disable-github control",
                         "audience_assertions": "native audience assertions for this recipient"},
            "scope": "private counts and booleans only; no handles, arguments, bodies, identities or credentials"}


def observe_required_owner_loss(root, capture, recipient, citation, acquire, follow):
    """Matched enabled/disabled/restored fresh exact CI actions.

    Disabling the owner also refuses admission and revalidation, so a refusal
    alone cannot show which boundary lost the owner or that the toggle (not an
    unrelated handle invalidation) caused it. Each case therefore starts from a
    fresh exact action for the same recipient, purpose and cited pin, and the
    disabled refusal must be correlated with its own call slice and the toggle
    window and with the fixture gate's own audit that disable-github refused
    it; a non-delivery without that evidence is INCOMPLETE. A transport attempt
    is neither required nor assumed.
    """
    pin = citation["source"]["pin"]
    value = {"status": "INCOMPLETE", "cited": citation["source"]}
    toggle = root / "disable-github"

    def fresh(name):
        action = acquire()
        if (not isinstance(action, dict) or action.get("purpose") != "inspect" or action.get("target") != pin or
                action.get("tool") != "loom.history" or (action.get("input") or {}).get("operation") != "inspect"):
            raise IncompleteWitness(f"{name} control is not a matched exact inspection of the cited source")
        return action

    def run(name, action):
        result = follow(recipient, action, f"{name} required CI owner exact action")
        call = read_call(capture, capture.index, recipient)
        if call["job"].get("input") != action["input"] or call["job"].get("name") != "history" or call["job"].get("role") != "direct":
            raise IncompleteWitness(f"{name} call is not the matched returned action")
        value[name] = call
        return result, call

    def delivered(name, result, call):
        try:
            verify_citation_original(result, {"purpose": "inspect", "target": pin}, citation)
        except IncompleteWitness as error:
            raise IncompleteWitness(f"{name} control did not deliver the exact original: {error}") from error
        if not call["released_view"]:
            raise IncompleteWitness(f"{name} control has no final released-view assertion")
        if call["owner_gate_refusals"]:
            raise IncompleteWitness(f"{name} control call recorded an owner gate refusal")
        call["boundary"] = "delivered"

    try:
        result, call = run("enabled", fresh("enabled"))
        delivered("enabled", result, call)
        action = fresh("disabled")
        with toggle.open("x", encoding="utf-8") as stream:
            stream.write("disabled")
        disabled_at = time.time_ns()
        capture.note("required-owner-disabled", action=action, session=recipient, at_ns=disabled_at)
        try:
            terminal, call = run("disabled", action)
        finally:
            toggle.unlink()
            restored_at = time.time_ns()
            capture.note("required-owner-restored", at_ns=restored_at)
        value["toggle_window_ns"] = {"disabled_at": disabled_at, "restored_at": restored_at}
        if not disabled_at <= call["started_ns"] <= call["ended_ns"] <= restored_at:
            raise IncompleteWitness("disabled call is not inside the toggle window")
        if (not isinstance(terminal, dict) or terminal.get("kind") != "failure" or terminal.get("status") not in ("unavailable", "invalidated") or
                terminal.get("view") is not None or terminal.get("representation") is not None or call["released_view"]):
            raise IncompleteWitness("disabled call did not return explicit non-delivery without a released view")
        if not call["owner_gate_refusals"]:
            raise IncompleteWitness("disabled call has no correlated owner gate refusal for disable-github; "
                                    "the refusal is not attributable to the owner toggle")
        call["boundary"] = observed_boundary(call, False)
        call["owner_transport_attempted"] = bool(call["owner_transport_attempts"])
        value["terminal"] = terminal
        result, call = run("restored", fresh("restored"))
        delivered("restored", result, call)
        value["status"] = "OBSERVED"
    except IncompleteWitness as error:
        value["reason"] = str(error)
        # An unestablished case is never read as a delivered control or owner loss.
        for name in ("enabled", "disabled", "restored"):
            if name in value:
                value[name].setdefault("boundary", "not-established")
    return value


def owner_inputs():
    return {"repository": REPOSITORY, "ci_commit": HEAD,
            "other_commit": OTHER, "document_commit": DOC, "document_path": DOC_PATH}


def composed_journey(root, report, capture, variant, config, producers, session, add, invoke, restart, set_permissions, interrupt, *, resume=False):
    a, b, c, noise = producers
    question, b_question = config["question"], config["b_question"]
    denied = variant != "permitted-only"
    if not resume:
        report["fixture_roles"] = {"A": a, "B": b, "C": c, "noise": noise}
        report["owner_inputs"] = owner_inputs()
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

    if not resume:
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
        acknowledgement_offer = next((r["reference"] for r in anchor["record_references"] if r["target"]["kind"] == "claim"), None)
        capture.note("returned-record-reference", reference=acknowledgement_offer, session=a)
        if acknowledgement_offer is None:
            raise RuntimeError("Ordinary anchor acknowledgement lacks its required typed claim offer")
        a_check = record(a, "Manifest handoff race: later isolated retry retained one publisher.", {
            "subjects": [source(known_commit(HEAD))],
            "relations": [{"kind": "assesses", "target": acknowledgement_offer, "scope": "Synthetic isolated A retry only"}],
            "evidence": [{"ref": document(), "role": "citation"}],
            "checks": [{"proposition": "One active publisher", "subject": source(known_commit(HEAD)),
                        "result": "pass", "method": "Synthetic isolated authored check",
                        "coverage": "A only; not actual workflow verification"}],
        }, kind="assessment", verdict="pass")

        def seed_b():
            stage("B-denied-source")
            extra_relations = [
                {"kind": "challenges", "target": {"kind": "claim", "claim": a_check["claims"][0]["id"]}, "scope": "Synthetic B-only degree variation"},
                {"kind": "challenges", "target": claim, "scope": "Independent synthetic B-only challenge"},
            ][:config["extra_relations"]]
            padding = (" hidden rotation" * (config["padding"] + 1))[:config["padding"]]
            contrary = record(b, config["b_text"] + padding, {
                "subjects": [source(known_commit(OTHER))],
                "relations": [{"kind": "assesses", "target": claim, "scope": "Synthetic B retry only"}, *extra_relations],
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
            for index in range(config["extra_records"]):
                record(b, f"Manifest handoff race during rotation duplicate publication, hidden competitor {index}.", {
                    "limitations": ["B-only additional material."],
                })
            return contrary, exclusive

        b_records = seed_b() if denied and config["order"] == "early" else None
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
        if denied and config["order"] == "late":
            b_records = seed_b()
        if denied:
            stage("C-dependent-on-B")
            record(c, "Manifest handoff race: interpretation dependent on B's prior retry.", {
                "evidence": [{"ref": pin_ref(b_records[0]), "role": "support"},
                             {"ref": document(), "role": "citation"}],
                "limitations": ["Depends on B; no independent claim about the shared document."],
            })
        stage("stop-and-reopen")
        restart("ordinary-fixture", review=True)
        report["status"] = "STOPPED FIXTURE PREPARED"
        report["producer_calls"] = capture.index
        return

    def find_action(question, purpose, kind=None, recipient=None):
        recipient = reader if recipient is None else recipient
        action = find_returned_action(
            discover(recipient, question), purpose, kind,
            lambda page: follow(recipient, page, "foundation continuation"),
            lambda page: capture.note("continuation-cycle", action=page, session=recipient),
        )
        if action is None:
            capture.note("action-not-returned", purpose=purpose, target_kind=kind, question=question)
        return action

    def witness(kind, status, **details):
        value = {"status": status, **details}
        report.setdefault("retained_citation_witnesses", {})[kind] = value
        capture.note("retained-citation-witness", target_kind=kind, **value)

    def record_exact_citation(kind, action, original):
        stage("standalone-reference-" + kind)
        try:
            identity, ref = citation_reference(original, action)
            if identity["pin"]["key"]["kind"] != kind:
                raise IncompleteWitness("returned source kind differs from exploratory request")
            statement = "Manifest handoff retained exact " + kind + " citation."
            capture.note("returned-record-reference", reference=ref, session=reader)
            before = capture.snapshot(root, "before-citation-" + kind, include_rows=True)
            ack = invoke(reader, "direct", "record", {"operation": "add", "kind": "result",
                "statement": statement, "semantic": {"version": 1,
                "evidence": [{"ref": ref["reference"], "role": "citation"}]}})
            after = capture.snapshot(root, "after-citation-" + kind, include_rows=True)
            citation = bind_citation(ack, before, after, reader, statement, identity)
            witness(kind, "RECORDED; RECOVERY PENDING", citation=citation)
            return citation
        except IncompleteWitness as error:
            witness(kind, "INCOMPLETE", reason=str(error))
            return None

    def recovery_action(recipient, citation):
        request = citation_question(citation, (a, c))
        reasons = []
        def cycle(page):
            capture.note("continuation-cycle", action=page, session=recipient)
            reasons.append("citation continuation cycle")
        action = find_citation_action(history(recipient, request, prompt=request["question"]), citation,
            lambda page: follow(recipient, page, "citation foundation continuation"), cycle, reasons.append)
        if action is None:
            raise IncompleteWitness("; ".join(reasons))
        return action

    def open_citation(recipient, citation):
        action = recovery_action(recipient, citation)
        opened = follow(recipient, action, "fresh citation question returned exact original")
        verify_citation_original(opened, action, citation)
        return opened

    def ci_followup(recipient, citation, original):
        pin = citation["source"]["pin"]
        def observe(name, status, **details):
            value = {"status": status, **details}
            report[name] = value
            capture.note(name, **value)

        stage("focused-ci-inverse-continuation")
        try:
            inverse = offer(original, "expand")
            if not inverse or inverse.get("target") != {"kind": "source", "pin": pin}:
                raise IncompleteWitness("exact CI inverse action not returned")
            stop = []
            count = 0
            remaining = None
            first = follow(recipient, inverse, "recovered CI exact inverse")
            for result in returned_pages(first, lambda page: follow(recipient, page, "CI inverse continuation"),
                                         lambda _: stop.append("cycle"), lambda _: stop.append("bound")):
                count += 1
                remaining = offer(result, "continue")
                if ((result or {}).get("kind") != "foundation" or result.get("status") != "available" or
                        (view(result).get("subject") or {}).get("ref", {}).get("pin") != pin):
                    stop.append("inverse page unavailable or changed exact subject")
                    break
            if count < 2:
                stop.append("no CI inverse continuation observed")
            if remaining is not None:
                stop.append("CI inverse continuation remains returned")
            observe("ci_inverse_followup", "INCOMPLETE" if stop else "OBSERVED",
                    pages=count, remaining=remaining, reasons=stop)
        except IncompleteWitness as error:
            observe("ci_inverse_followup", "INCOMPLETE", reason=str(error))

        # A separate fresh citation selection avoids reusing an inspection's
        # potentially evicted continuation after consuming inverse pages.
        stage("focused-ci-raw-comparison-capture")
        try:
            current = open_citation(recipient, citation)
            identity = current["representation"]
            initial = current["fragment"]
            seen = set()
            count = 1
            while offer(current, "continue") is not None and count < 256:
                continuation = offer(current, "continue")
                token = json.dumps(continuation["input"], sort_keys=True)
                if token in seen:
                    raise IncompleteWitness("CI original continuation cycle")
                seen.add(token)
                offset = current["fragment"]["to"]
                current = follow(recipient, continuation, "CI original continuation for Reviewer")
                count += 1
                if ((current or {}).get("kind") != "original" or current.get("status") != "available" or
                        current.get("representation") != identity or current["fragment"]["from"] != offset or
                        any(current["fragment"][k] != initial[k] for k in
                            ("content_json_sha256", "total_characters", "total_utf8_bytes"))):
                    raise IncompleteWitness("CI original continuation unavailable or changed representation/stream")
            if offer(current, "continue") is not None or current["fragment"]["to"] != initial["total_characters"]:
                raise IncompleteWitness("CI original stream incomplete within existing bound")
            observe("ci_raw_comparison", "PENDING REVIEWER RAW COMPARISON", source=citation["source"], fragments=count)
        except IncompleteWitness as error:
            observe("ci_raw_comparison", "INCOMPLETE", reason=str(error))

        stage("focused-required-owner-unavailable")
        # Fresh exact actions are acquired while the owner is enabled; disabling
        # also refuses parent admission, so the three matched calls and their
        # correlated refusal boundary, not a bare failure, carry the causation.
        value = observe_required_owner_loss(root, capture, recipient, citation,
                                            lambda: recovery_action(recipient, citation), follow)
        report["required_owner_unavailable"] = value
        capture.note("required_owner_unavailable", **value)

    def recover_citations(citations, *, focused=False, kinds=None, correlate=False):
        selected = [c for c in citations if kinds is None or c["source"]["pin"]["key"]["kind"] in kinds]
        if not selected:
            return
        mark = capture.index
        stage("restart-for-retained-references")
        restart("retained-references")
        fresh = session("direct")
        set_permissions(fresh, "direct", rules(fresh))
        for citation in selected:
            kind = citation["source"]["pin"]["key"]["kind"]
            stage("retained-reference-recovery-" + kind)
            try:
                opened = open_citation(fresh, citation)
                witness(kind, "OBSERVED", citation=citation)
            except IncompleteWitness as error:
                witness(kind, "INCOMPLETE", citation=citation, reason=str(error))
                continue
            if focused and kind == "ci-job":
                ci_followup(fresh, citation, opened)
                if correlate:
                    report["ci_owner_correlation"] = owner_correlation(capture, mark + 1, capture.index, fresh)
                    capture.note("ci_owner_correlation", **report["ci_owner_correlation"])

    mode = config.get("observation_mode")
    if mode in OBSERVATION_MODES:
        if denied:
            raise RuntimeError("Focused citation follow-up is permitted-only")
        recovered = OBSERVATION_MODES[mode]
        report["observation_mode"] = mode
        reader = session("direct")
        report["matched_recipient"] = reader
        set_permissions(reader, "direct", rules(reader))
        citations = []
        # Setup is identical in every mode: all three exact citations are
        # recorded in the same Store so the mixed dependency composition remains.
        for kind in ("ledger", "ci-job", "git-document"):
            stage("focused-original-" + kind)
            action = find_action(question, "inspect", kind)
            citation = record_exact_citation(kind, action, follow(reader, action, "fresh exact for reference"))
            if citation is not None:
                citations.append(citation)
        omitted = [k for k in ("ledger", "ci-job", "git-document") if k not in recovered]
        if omitted:
            # Already accepted recovery exercises are not repeated; say so explicitly.
            report["recovery_omitted_by_mode"] = omitted
            capture.note("recovery-omitted-by-mode", kinds=omitted, mode=mode)
        recover_citations(citations, focused=True, kinds=recovered, correlate=mode == "ci-citation-recovery")
        for name in ("ci_inverse_followup", "ci_raw_comparison", "required_owner_unavailable"):
            report.setdefault(name, {"status": "INCOMPLETE", "reason": "exact CI citation recovery not established"})
        report["status"] = "OBSERVATION SEQUENCE FINISHED"
        report["observed_calls"] = capture.index
        report["acceptance"] = "NOT ASSESSED"
        return

    # Obtain the exclusive B page first, then the mixed page so its parent
    # remains the newest binding at the actual final-release barrier.
    sid = session("direct")
    report["revocation_recipient"] = sid
    stage("initial-B-only-question")
    old = discover(sid, b_question)
    stage("initial-authorized-question")
    before = discover(sid, question)
    reselect = offer(before, "reselect")
    stale_mixed = offer(before, "inspect")
    stale_b = offer(old, "inspect")
    stale_reference = next((r for r in view(before).get("record_references", []) if r["target"]["kind"] == "claim"), None)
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
        stage("old-parent-write-after-revocation")
        capture.note("returned-record-reference", reference=stale_reference, session=sid)
        if stale_reference is not None:
            capture.snapshot(root, "before-refused-write")
            invoke(sid, "direct", "record", {"operation": "add", "kind": "result",
                "statement": "Synthetic post-revocation write control.", "semantic": {"version": 1,
                "relations": [{"kind": "supports", "target": stale_reference["reference"], "scope": "Previously returned parent"}],
                "evidence": [{"ref": document(), "role": "citation"}]}})
            capture.snapshot(root, "after-refused-write")
        stage("indivisible-exact-comparison-after-denial")
        history(sid, {"operation": "compare", "question": question,
            "left": known_commit(HEAD), "right": known_commit(OTHER)})
        stage("indivisible-known-original-after-denial")
        history(sid, {"operation": "inspect", "ref": known_commit(OTHER)["ref"], "representation": "owner-original"})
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
    pages(reader, discover(reader, question), "matched sufficient continuation")
    stage("matched-insufficient-fresh-question")
    pages(reader, discover(reader, b_question), "matched insufficient continuation")
    stage("foreign-recipient-action")
    follow(reader, stale_mixed, "old mixed parent action from different recipient")

    # These scripted operator replies exercise native permission mechanics,
    # not participant consent. Run after the matched observations.
    if not denied:
        ask = {"action": "read", "resource": "loom:evidence:discover:session:" + a, "effect": "ask"}
        for decision in ("once", "reject"):
            stage("native-" + decision)
            set_permissions(reader, "direct", [*rules(reader), ask])
            history(reader, {"operation": "discover", "question": question}, prompt=question,
                    permission_reply=decision)
        set_permissions(reader, "direct", rules(reader))
        stage("native-pre-final-interruption")
        history(reader, {"operation": "discover", "question": question}, prompt=question,
                final_action=lambda: interrupt(reader))

    # Exercise the actual returned action inputs. Each source is selected by
    # a visible type, not a hidden contributor ID or synthesized handle.
    # Re-select before each independent action family to bound handle age.
    stage("returned-comparison")
    pages(reader, follow(reader, find_action(question, "compare"), "comparison"), "comparison continuation")
    citations = []
    for kind in ("ledger", "ci-job", "git-document"):
        stage("returned-exact-" + kind)
        action = find_action(question, "inspect", kind)
        original = follow(reader, action, "named exact " + kind)
        if original is None:
            if not denied:
                witness(kind, "INCOMPLETE", reason="exploratory original unavailable")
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
            action = find_action(question, "inspect", kind)
            citation = record_exact_citation(kind, action, follow(reader, action, "fresh exact for reference"))
            if citation is not None:
                citations.append(citation)

    if not denied:
        stage("permitted-combined-page-write")
        parent = discover(reader, question)
        ref = next((r for r in view(parent).get("record_references", []) if r["target"]["kind"] == "claim"), None)
        capture.note("returned-record-reference", reference=ref, session=reader)
        if ref is not None:
            capture.snapshot(root, "before-permitted-write")
            invoke(reader, "direct", "record", {"operation": "add", "kind": "result",
                "statement": "Synthetic combined parent write control.", "semantic": {"version": 1,
                "relations": [{"kind": "supports", "target": ref["reference"], "scope": "Current parent"}],
                "evidence": [{"ref": document(), "role": "citation"}]}})
            capture.snapshot(root, "after-permitted-write")
    recover_citations(citations)

    if not denied:
        stage("optional-owner-disabled")
        (root / "disable-github").write_text("disabled")
        try:
            discover(reader, question)
        finally:
            (root / "disable-github").unlink()
    report["status"] = "OBSERVATION SEQUENCE FINISHED"
    report["observed_calls"] = capture.index
    report["acceptance"] = "NOT ASSESSED"
