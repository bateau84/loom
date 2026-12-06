"""T08-H1 observational composition of the existing installed fixture.

No independent oracle, normalized projection, product verdict, new owner,
provider or ledger insertion. Outputs contain authorized raw source material;
retain locally for the Reviewer only. The scripted model is an engineering
driver, not a human or fresh-agent participant.

Only the driver-independent observation and verification logic is kept in this tree.
The privileged host runner, stopped-fixture custody gate and operator runbook that
drove the accepted installed run are intentionally absent; see
docs/architecture/qualification/t08-narrow-installed-ci-recovery.md.
"""
from __future__ import annotations

import hashlib
import json
import re
import stat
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
# The owner identities the fixture authorizes (mirrored from the fixture host's own allowlist in tests/t05-host/server.ts and
# checked against it by a test): the repository, the one corpus root and blob of the shared document, and the exact CI jobs.
OWNER_REPOSITORY_ID = 1378151150
DOC_BLOB = "9f8394cf215fdedf19cb999e118cae823fd113e1"
DOC_ROOT = ""
AUTHORIZED_CI_JOBS = {(47153775923, 1): 144422090856, (47153775923, 2): 144423153854, (47153775923, 3): 144426582788,
                      (47158232794, 1): 144438102889}


def authorized_source(pin):
    """A complete pin must also be an authorized fixture source: right repository, and for a document the right corpus root and blob,
    for a CI job one of the authorized jobs. Ledger pins carry no owner identity."""
    key = pin["key"]
    if key["kind"] == "ledger":
        return True
    if key["repo"] != {"host": "github.com", "repository_id": OWNER_REPOSITORY_ID}:
        return False
    if key["kind"] == "git-document":
        return (key["root"], key["commit"], key["path"], key["blob"]) == (DOC_ROOT, DOC, DOC_PATH, DOC_BLOB)
    return AUTHORIZED_CI_JOBS.get((key["run"], key["attempt"])) == key["job"]

# The five ordinary producer writes of the permitted-only fixture, in call order:
# (stage, role, kind, statement). The producer phase and the independent setup
# verification share this one table, so the recorded evidence is checked against
# exactly what was asked to be written.
PRODUCER_BINDINGS = (
    ("A-local-and-CI", "A", "concern", "Manifest handoff race during rotation may cause duplicate publication."),
    ("A-local-and-CI", "A", "assessment", "Manifest handoff race: later isolated retry retained one publisher."),
    ("C-independent-document", "C", "result", "Manifest handoff race: documentary assessment leaves the installed retry unresolved."),
    ("C-independent-document", "C", "concern", "Manifest handoff race: independent C observation remains unresolved."),
    ("unrelated-distractor", "noise", "result", "Unrelated fixture package cache cleanup."),
)
CITATION_KINDS = ("ledger", "ci-job", "git-document")
FOCUSED_SETUP_CONTRACT = "t08-h131-focused-setup/v1"
CI_FOCUSED_MODE = "ci-citation-recovery"


def citation_statement(kind):
    return "Manifest handoff retained exact " + kind + " citation."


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
            not complete_pin(pin) or not authorized_source(pin) or not action or action.get("purpose") != "inspect" or action.get("target") != pin or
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


MAX_ARTIFACT_BYTES = 32 * 1024 * 1024


def read_artifact(output, rel, seen):
    """One captured regular file, bounded and never through a link; remember its digest."""
    path = output / rel
    try:
        info = path.lstat()
    except OSError as error:
        raise IncompleteWitness("captured artifact missing: " + rel) from error
    if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_ARTIFACT_BYTES:
        raise IncompleteWitness("captured artifact is not a bounded regular file: " + rel)
    raw = path.read_bytes()
    seen[rel] = hashlib.sha256(raw).hexdigest()
    try:
        return json.loads(raw)
    except ValueError as error:
        raise IncompleteWitness("captured artifact unreadable: " + rel) from error


def read_snapshot(output, label, seen):
    """A Store snapshot receipt whose rows still match their own recorded digest."""
    value = read_artifact(output, f"ledger-{label}.json", seen)
    if (not isinstance(value, dict) or not isinstance(value.get("rows"), list) or
            not isinstance(value.get("store_id"), str) or not value["store_id"] or
            not isinstance(value.get("rows_sha256"), str)):
        raise IncompleteWitness(f"Store snapshot {label} is malformed")
    serialized = json.dumps(value["rows"], ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if hashlib.sha256(serialized).hexdigest() != value["rows_sha256"]:
        raise IncompleteWitness(f"Store snapshot {label} rows do not match their recorded digest")
    return value


def read_calls(output, seen):
    """The contiguous call inventory: invocation records by number; results are read on demand."""
    directory = output / "calls"
    try:
        if not stat.S_ISDIR(directory.lstat().st_mode):
            raise OSError("not a directory")
        names = sorted(p.name for p in directory.iterdir())
    except OSError as error:
        raise IncompleteWitness("captured call inventory unavailable") from error
    if not names or names != [f"{i:04d}" for i in range(1, len(names) + 1)]:
        raise IncompleteWitness("captured call inventory is not contiguous")
    calls = {}
    for number, name in enumerate(names, 1):
        invocation = read_artifact(output, f"calls/{name}/invocation.json", seen)
        if not isinstance(invocation, dict) or not isinstance(invocation.get("job"), dict):
            raise IncompleteWitness(f"call {name} invocation is malformed")
        calls[number] = invocation
    return calls


def call_result(output, number, seen):
    return read_artifact(output, f"calls/{number:04d}/public-result.json", seen)


# Producers that carry material dependencies in the mixed fixture: number -> the relation kind to the first producer's claim.
# The A check (2) and the C result (3) each cite the shared document; both relate to producer 1's authored claim.
MATERIAL_PRODUCERS = {2: "assesses", 3: "addresses"}


def persisted_document(statement, actor):
    """The persisted required source dependency on the shared document, in the form accepted for citations."""
    for e in (statement.get("evidence") or []):
        pin = ((e.get("ref") or {}).get("pin") or {})
        public = {k: v for k, v in pin.items() if k != "resolution"}
        key = public.get("key") or {}
        if (key.get("kind") == "git-document" and key.get("commit") == DOC and key.get("path") == DOC_PATH and complete_pin(public) and
                authorized_source(public) and
                cites([e], public, actor, persisted=True) and requires_source(statement, public)):
            return public
    raise IncompleteWitness("persisted row lacks the required source dependency on the shared document")


CI_PROPOSITION = "One active publisher"


def public_pin(pin):
    return {k: v for k, v in pin.items() if k != "resolution"} if isinstance(pin, dict) else pin


def persisted_commit_pin(pin, commit):
    """A GitHub commit pin exactly as the product persists it: public identity of `commit`, plus the owner-only resolution."""
    key = (pin or {}).get("key") if isinstance(pin, dict) else None
    public = public_pin(pin)
    repo = (key or {}).get("repo") if isinstance(key, dict) else None
    return (isinstance(pin, dict) and isinstance(pin.get("resolution"), dict) and set(public) == {"key", "revision", "representation"} and
            isinstance(key, dict) and set(key) == {"kind", "repo", "commit"} and key["kind"] == "git-commit" and key["commit"] == commit and
            isinstance(repo, dict) and set(repo) == {"host", "repository_id"} and repo["host"] == "github.com" and
            repo["repository_id"] == OWNER_REPOSITORY_ID and
            public["revision"] == "commit:" + commit and public["representation"] == "owner-fields")


def persisted_ci_material(statement, relation_required):
    """The A assessment's CI subject, check and required source binding, as recorded (not as requested).

    The retained grammar puts the subject at statement.scope.subjects[], the check at statement.checks[] with its own subject,
    and the exact commit pin among the required source dependencies of the statement. Nothing is searched for recursively.
    """
    scope = statement.get("scope") or {}
    subjects, checks = scope.get("subjects"), statement.get("checks")
    if not (isinstance(subjects, list) and len(subjects) == 1 and isinstance(checks, list) and len(checks) == 1):
        raise IncompleteWitness("A assessment does not record exactly one CI subject and one CI check")
    subject, check = subjects[0], checks[0]
    ref = (subject or {}).get("ref") or {}
    pin = ref.get("pin")
    if (subject.get("kind") != "source" or ref.get("state") != "established" or not persisted_commit_pin(pin, HEAD) or
            [public_pin(p) for p in ref.get("basis") or []] != [public_pin(pin)]):
        raise IncompleteWitness("A assessment subject is not the established CI commit")
    if (check.get("proposition") != CI_PROPOSITION or check.get("result") != "pass" or check.get("subject") != subject or
            check.get("strength") != "reported" or check.get("basis") != []):
        raise IncompleteWitness("A assessment check is not the expected CI check on that exact commit")
    wanted = {"kind": "source", "pin": pin}
    for name, required in (("statement", (statement.get("dependencies") or {}).get("required")), ("relation", relation_required)):
        if not (isinstance(required, list) and wanted in required):
            raise IncompleteWitness(f"A assessment {name} does not require the CI commit source it records")
    return {"commit": HEAD, "check": CI_PROPOSITION, "result": "pass"}


def persisted_relation(statement, kind, claim):
    """Exactly one persisted relation of this kind to this prior claim, whose own required dependencies include that claim."""
    relations = statement.get("relations")
    if not (isinstance(relations, list) and len(relations) == 1 and isinstance(relations[0], dict)):
        raise IncompleteWitness("persisted row does not hold exactly one typed relation")
    relation = relations[0]
    if relation.get("kind") != kind:
        raise IncompleteWitness(f"persisted relation kind is {relation.get('kind')!r}, not {kind!r}")
    if relation.get("target") != {"kind": "prior-claim", "claim": claim}:
        raise IncompleteWitness("persisted relation does not target the first producer's claim as a prior claim")
    required = (relation.get("dependencies") or {}).get("required")
    if not (isinstance(required, list) and {"kind": "claim", "claim": claim} in required):
        raise IncompleteWitness("persisted relation does not require the claim it relates to")
    return relation


def producer_materials(number, given, first_ack, raw, actor):
    """Bind the input actually sent to the dependencies actually persisted; the expected composition is fixed here."""
    semantic = given.get("semantic") or {}
    evidence, relations = semantic.get("evidence") or [], semantic.get("relations") or []
    if number not in MATERIAL_PRODUCERS:
        if evidence or relations:
            raise IncompleteWitness(f"producer binding {number} requested dependencies outside the expected composition")
        return None
    kind = MATERIAL_PRODUCERS[number]
    if evidence != [{"ref": document(), "role": "citation"}] or len(relations) != 1 or relations[0].get("kind") != kind:
        raise IncompleteWitness(f"producer binding {number} input is not the expected document citation and {kind} relation")
    if number == 2:
        ci = source(known_commit(HEAD))
        checks = semantic.get("checks") or []
        if (semantic.get("subjects") != [ci] or len(checks) != 1 or checks[0].get("subject") != ci or checks[0].get("proposition") != CI_PROPOSITION or
                checks[0].get("result") != "pass"):
            raise IncompleteWitness("producer binding 2 input is not the expected CI subject and check")
    elif semantic.get("subjects") or semantic.get("checks"):
        raise IncompleteWitness(f"producer binding {number} requested a subject or check outside the expected composition")
    claim = ((first_ack or {}).get("claims") or [{}])[0].get("id")
    offers = [r.get("reference") for r in (first_ack or {}).get("record_references", []) if (r.get("target") or {}).get("kind") == "claim"]
    expected = offers[0] if number == 2 and len(offers) == 1 else {"kind": "claim", "claim": claim}
    if claim is None or relations[0].get("target") != expected:
        raise IncompleteWitness(f"producer binding {number} relation does not target the first producer's returned claim")
    statement = raw["data"]["semantic_v1"]["statement"]
    pin = persisted_document(statement, actor)
    relation = persisted_relation(statement, kind, claim)
    materials = {"document": {"commit": pin["key"]["commit"], "path": pin["key"]["path"]}, "claim": claim, "relation": kind}
    if number == 2:
        materials["ci"] = persisted_ci_material(statement, (relation.get("dependencies") or {}).get("required"))
    return materials


def verify_producers(output, calls, stopped, seen, roles):
    """Five ordinary producer bindings: call, acknowledgement, persisted row and material dependencies agree."""
    sessions = {}
    acks = {}
    found = []
    for number, (stage, role, kind, statement) in enumerate(PRODUCER_BINDINGS, 1):
        invocation = calls.get(number)
        if invocation is None:
            raise IncompleteWitness(f"producer binding {number} has no captured call")
        job = invocation["job"]
        given = job.get("input") or {}
        if (invocation.get("stage") != stage or job.get("name") != "record" or job.get("role") != "reader" or
                given.get("operation") != "add" or given.get("kind") != kind or given.get("statement") != statement or
                not isinstance(invocation.get("session"), str) or not invocation["session"]):
            raise IncompleteWitness(f"producer binding {number} is not the ordinary {kind} write for stage {stage}")
        sid = invocation["session"]
        if sessions.setdefault(role, sid) != sid:
            raise IncompleteWitness(f"producer binding {number} was written by a different session than its role")
        ack = call_result(output, number, seen)
        record = (ack or {}).get("record")
        if (not isinstance(ack, dict) or ack.get("format") != "loom-semantic-record/v1" or not complete_pin(record) or
                record["key"]["kind"] != "ledger" or record["key"]["session_id"] != sid or
                record["key"]["store_id"] != stopped["store_id"]):
            raise IncompleteWitness(f"producer binding {number} lacks its ordinary recording acknowledgement")
        rows = [r for r in stopped["rows"] if r.get("id") == record["key"]["record_id"]]
        if len(rows) != 1:
            raise IncompleteWitness(f"producer binding {number} acknowledgement does not name exactly one persisted row")
        row = rows[0]
        try:
            raw = json.loads(row["data"])
            persisted = (row["session_id"] == sid and row["kind"] == kind and raw["id"] == row["id"] and
                         raw["session_id"] == sid and raw["kind"] == kind and raw["data"]["statement"] == statement and
                         hashlib.sha256(row["data"].encode("utf-8")).hexdigest() == record["revision"])
        except (KeyError, TypeError, ValueError):
            persisted = False
        if not persisted:
            raise IncompleteWitness(f"producer binding {number} persisted row differs from its call or acknowledgement")
        acks[number] = ack
        materials = producer_materials(number, given, acks.get(1), raw, {"session_id": sid, "agent": raw["agent"]})
        item = {"call": number, "stage": stage, "role": role, "kind": kind, "record_id": row["id"], "revision": record["revision"]}
        if materials:
            item["materials"] = materials
        found.append(item)
    if len(set(sessions.values())) != len(sessions):
        raise IncompleteWitness("producer roles are not distinct sessions")
    if roles is not None and {k: sessions.get(k) for k in roles} != dict(roles):
        raise IncompleteWitness("producer sessions differ from the fixture roles")
    return found, sessions


def verify_inspection_chain(output, calls, kind, write_number, sid, write_input, seen):
    """Returned action -> the actual captured inspection -> the exact returned write reference, all by the matched recipient."""
    stage = "focused-original-" + kind
    history = {n: c for n, c in calls.items() if c.get("stage") == stage and c["job"].get("name") == "history" and n < write_number}
    inspections = [n for n in sorted(history) if (history[n]["job"].get("input") or {}).get("operation") == "inspect"]
    if len(inspections) != 1:
        raise IncompleteWitness(f"{kind} citation has {len(inspections)} captured inspections, not exactly one")
    inspection = inspections[0]
    given = history[inspection]["job"]["input"]
    if history[inspection].get("session") != sid:
        raise IncompleteWitness(f"{kind} citation was inspected by a different recipient than the one that wrote it")
    offers = []
    for earlier in sorted(history):
        if earlier >= inspection or history[earlier].get("session") != sid:
            continue
        try:
            page = call_result(output, earlier, seen)
        except IncompleteWitness:
            continue
        offers += [(earlier, a) for a in actions(page) if a.get("purpose") == "inspect" and a.get("input") == given and
                   ((a.get("target") or {}).get("key") or {}).get("kind") == kind]
    if not offers:
        raise IncompleteWitness(f"{kind} citation inspection input was not returned by an earlier page of the same recipient")
    offered_by, action = offers[0]
    original = call_result(output, inspection, seen)
    identity, reference = citation_reference(original, action)       # the returned original must be exactly the offered target
    if identity["pin"]["key"]["kind"] != kind:
        raise IncompleteWitness(f"{kind} citation source is a different kind of original")
    if (write_input.get("semantic") or {}).get("evidence") != [{"ref": reference["reference"], "role": "citation"}]:
        raise IncompleteWitness(f"{kind} citation write does not use the exact reference returned by that inspection")
    return identity, offered_by, inspection


def verify_citations(output, calls, stopped, producer_sessions, seen):
    """Three exact citation writes, each bound to its own persisted append, evidence and required source."""
    found = []
    previous = stopped
    writers = set()
    for kind in CITATION_KINDS:
        stage = "standalone-reference-" + kind
        writes = [n for n, c in calls.items() if c.get("stage") == stage and c["job"].get("name") == "record"]
        if len(writes) != 1:
            raise IncompleteWitness(f"{kind} citation has {len(writes)} recording calls, not exactly one")
        number = writes[0]
        invocation = calls[number]
        given = invocation["job"].get("input") or {}
        sid = invocation.get("session")
        statement = citation_statement(kind)
        if (given.get("operation") != "add" or given.get("kind") != "result" or given.get("statement") != statement or
                not isinstance(sid, str) or not sid or sid in producer_sessions.values()):
            raise IncompleteWitness(f"{kind} citation write is not the exact recipient result write")
        writers.add(sid)
        identity, offered_by, inspection = verify_inspection_chain(output, calls, kind, number, sid, given, seen)
        before = read_snapshot(output, "before-citation-" + kind, seen)
        after = read_snapshot(output, "after-citation-" + kind, seen)
        # Earlier rows must survive unchanged as a prefix; ordinary read calls between writes may append their own rows.
        if before["store_id"] != previous["store_id"] or before["rows"][:len(previous["rows"])] != previous["rows"]:
            raise IncompleteWitness(f"{kind} citation did not start from the preceding Store state")
        try:
            bound = bind_citation(call_result(output, number, seen), before, after, sid, statement, identity)
        except IncompleteWitness as error:
            raise IncompleteWitness(f"{kind} citation: {error}") from error
        found.append({"kind": kind, "call": number, "record_id": bound["record"]["key"]["record_id"],
                      "revision": bound["record"]["revision"], "claim": bound["claim"], "offered_by_call": offered_by,
                      "inspection_call": inspection, "write_reference": "returned-source-reference",
                      "source_pin": identity["pin"], "source_representation_sha256": identity["representation_sha256"]})
        previous = after
    if len(writers) != 1:
        raise IncompleteWitness("the three citations were not written by one matched recipient")
    if [c["call"] for c in found] != sorted(c["call"] for c in found):
        raise IncompleteWitness("citation writes are out of order")
    return found, previous


def verify_focused_setup(output, *, restarted, roles=None):
    """Recompute the mixed-composition setup from captured artifacts alone.

    Reads only the private call inventory and Store snapshot receipts under
    ``output``; takes no report, status or count from the driver. ``restarted``
    additionally requires that the reopened Store preserved every row. Missing,
    wrong, duplicate or partial evidence is INCOMPLETE and reported by reason;
    nothing here grants raw acquisition by itself.
    """
    output = Path(output)
    seen = {}
    result = {"contract": FOCUSED_SETUP_CONTRACT, "status": "INCOMPLETE", "restart_checked": bool(restarted),
              "restart_preserved": False, "checks": {}, "reasons": [], "producers": [], "citations": [], "rows": {}}
    checks = result["checks"]

    def check(name, action, *args):
        try:
            return action(*args)
        except IncompleteWitness as error:
            checks[name] = "FAIL"
            result["reasons"].append(f"{name}: {error}")
        except (KeyError, TypeError, AttributeError, ValueError, IndexError) as error:
            checks[name] = "FAIL"
            result["reasons"].append(f"{name}: malformed captured evidence ({type(error).__name__})")
        return None

    stopped = check("store", read_snapshot, output, "ordinary-fixture-stopped", seen)
    if stopped is not None:
        reopened = check("store", read_snapshot, output, "ordinary-fixture-reopened", seen)
        if reopened is not None and (reopened["store_id"] != stopped["store_id"] or reopened["rows"] != stopped["rows"]):
            checks["store"] = "FAIL"
            result["reasons"].append("store: the reopened Store differs from the stopped producer Store")
        result["store_id"] = stopped["store_id"]
        result["rows"]["stopped_sha256"] = stopped["rows_sha256"]
    checks.setdefault("store", "PASS" if stopped is not None and not result["reasons"] else "FAIL")
    calls = check("calls", read_calls, output, seen)
    checks.setdefault("calls", "PASS")
    producers = citations = final = None
    if stopped is not None and calls is not None:
        found = check("producers", verify_producers, output, calls, stopped, seen, roles)
        if found is not None:
            producers, sessions = found
            result["producers"] = producers
            checks["producers"] = "PASS"
            found = check("citations", verify_citations, output, calls, stopped, sessions, seen)
            if found is not None:
                citations, final = found
                result["citations"] = citations
                checks["citations"] = "PASS"
                ids = [p["record_id"] for p in producers] + [c["record_id"] for c in citations]
                claims = [json.dumps(c["claim"], sort_keys=True) for c in citations]
                pins = [json.dumps(c["source_pin"], sort_keys=True) for c in citations]
                if len(set(ids)) != 8 or len(set(claims)) != 3 or len(set(pins)) != 3:
                    checks["identities"] = "FAIL"
                    result["reasons"].append("identities: producer and citation records, claims or sources are not eight, "
                                             "three and three distinct identities")
                else:
                    checks["identities"] = "PASS"
                result["rows"]["setup_sha256"] = final["rows_sha256"]
    for name in ("producers", "citations", "identities"):
        checks.setdefault(name, "FAIL")
    if restarted:
        def preserved():
            if final is None:
                raise IncompleteWitness("no verified post-citation Store to compare")
            stopped_again = read_snapshot(output, "retained-references-stopped", seen)
            reopened_again = read_snapshot(output, "retained-references-reopened", seen)
            # The verified citations must be part of what was stopped, and the restart must preserve every stopped row exactly.
            if stopped_again["store_id"] != final["store_id"] or stopped_again["rows"][:len(final["rows"])] != final["rows"]:
                raise IncompleteWitness("restart: the stopped Store does not hold the verified citation rows")
            if reopened_again["store_id"] != stopped_again["store_id"] or reopened_again["rows"] != stopped_again["rows"]:
                raise IncompleteWitness("restart: the reopened Store differs from the stopped Store")
            return reopened_again["rows_sha256"]
        digest = check("restart", preserved)
        checks["restart"] = "PASS" if digest else "FAIL"
        result["restart_preserved"] = bool(digest)
        if digest:
            result["rows"]["restarted_sha256"] = digest
    else:
        checks["restart"] = "NOT-CHECKED"
    result["artifacts"] = dict(sorted(seen.items()))
    required = ("store", "calls", "producers", "citations", "identities")
    complete = (all(checks.get(n) == "PASS" for n in required) and not result["reasons"] and
                (checks["restart"] == "PASS" if restarted else True))
    result["status"] = "COMPLETE" if complete else "INCOMPLETE"
    result["eligible_for_ci_recovery"] = bool(complete and restarted)
    return result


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
    nested = json.loads((directory / "nested-tool-events.json").read_text(encoding="utf-8"))
    mine = correlate_events(events, call_identity(nested, recipient), recipient, (start["started_ns"], end["ended_ns"]))["assertions"]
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


MAX_CORRELATED_CALLS = 128
_LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,79}")
_TOKEN = re.compile(r"[a-z][a-z0-9-]{0,31}")


def label(value, pattern=_LABEL):
    """A bounded identifier or the literal 'unrecognized'; free text never enters the evidence."""
    return value if isinstance(value, str) and pattern.fullmatch(value) else "unrecognized"


def endpoint_class(endpoint):
    """Name the kind of repository endpoint without keeping its path, identifiers or query."""
    if not isinstance(endpoint, str):
        return "unclassified"
    parts = endpoint.split("?", 1)[0].split("/")
    if len(parts) < 4 or parts[0] != "" or parts[1] != "repos":
        return "other"
    rest = parts[4:]
    if not rest:
        return "repository"
    if rest[0] == "actions":
        if rest[1:2] == ["jobs"]:
            return "ci-job-logs" if rest[-1] == "logs" else "ci-job"
        return "ci-run" if rest[1:2] == ["runs"] else "actions-other"
    if rest[0] == "commits" or rest[:2] == ["git", "commits"]:
        return "commit"
    if rest[0] == "contents" or rest[:2] in (["git", "blobs"], ["git", "trees"]):
        return "document"
    return "other"


def trace_slice(trace, start, end, window=None):
    """The owner-trace rows between a call's own recorded offsets, attributed to that call only when they fit its window.

    Returns (state, rows-or-reason, detail): OBSERVED with the parsed rows (possibly none), TRACE-MISSING when the trace
    does not exist, TRACE-MISMATCHED when it exists but cannot be the stream these offsets were taken from or when a row
    is undated or lies outside the call's own (started_ns, ended_ns) window. Rows are never counted partially.
    """
    try:
        info = trace.lstat()
    except OSError:
        return "TRACE-MISSING", "owner I/O trace unavailable", {}
    if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_ARTIFACT_BYTES:
        return "TRACE-MISMATCHED", "owner I/O trace is not a bounded regular file", {}
    raw = trace.read_bytes()
    if (type(start) is not int or type(end) is not int or not 0 <= start <= end <= len(raw) or
            (start and raw[start - 1:start] != b"\n") or (end > start and raw[end - 1:end] != b"\n")):
        return "TRACE-MISMATCHED", "recorded call offsets do not fit the trace stream", {}
    try:
        rows = [json.loads(line) for line in raw[start:end].decode("utf-8").splitlines() if line]
    except ValueError:
        return "TRACE-MISMATCHED", "recorded call slice is not trace rows", {}
    if not all(isinstance(r, dict) and r.get("event") == "gh-exec-attempt" for r in rows):
        return "TRACE-MISMATCHED", "recorded call slice holds unexpected rows", {}
    if window is not None:
        low, high = window
        stamps = [r.get("at_ns") for r in rows]
        if not all(type(s) is int for s in stamps):
            return "TRACE-MISMATCHED", "a trace row in the call slice carries no time", {"rows": len(rows)}
        outside = [s for s in stamps if not low <= s <= high]
        if outside:
            return "TRACE-MISMATCHED", "trace rows in the call slice lie outside the call's own time window", {
                "rows_in_window": len(stamps) - len(outside), "rows_out_of_window": len(outside)}
    return "OBSERVED", rows, {}


def call_identity(nested, recipient):
    """The one completed tool call of this recipient (its tool call id and message id), or None when it cannot be named."""
    done = [e for e in nested or [] if isinstance(e, dict) and e.get("type") == "tool-after" and isinstance(e.get("data"), dict) and
            e["data"].get("status") == "completed" and e["data"].get("sessionID") == recipient]
    if len(done) != 1:
        return None
    data = done[0]["data"]
    ident = {k: data.get(k) for k in ("id", "messageID")}
    return ident if all(isinstance(v, str) and v for v in ident.values()) else None


def _tool_text(result):
    content = (result or {}).get("content") if isinstance(result, dict) else None
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(p["text"] for p in content if isinstance(p, dict) and p.get("type") == "text" and isinstance(p.get("text"), str))
    return None


def correlate_events(events, identity, recipient, window):
    """Classify every audited event of the slice against THIS call before any of it is attributed.

    An event is this call's only if its host time lies inside the call's own window and it names this call (the assertion's
    callID/messageID; the native request's source id) or, for the downstream provider input, carries this call's tool result.
    Same-recipient events outside the window, naming another call, or naming no call are counted apart and never used.
    """
    low, high = (window[0] // 1_000_000, window[1] // 1_000_000) if window else (None, None)
    out = {"assertions": [], "allows": [], "native": [], "downstream": [],
           "inventory": {"events": len(events), "foreign": 0, "outside_window": 0, "wrong_call": 0, "unattributed": 0, "malformed": 0}}
    inventory = out["inventory"]
    for e in events:
        data = e.get("data") if isinstance(e, dict) else None
        if not isinstance(data, dict):
            inventory["malformed"] += 1
            continue
        kind = e.get("type")
        if kind == "provider-request":
            session = (data.get("headers") or {}).get("x-opencode-session-id")
        else:
            session = data.get("sessionID")
        if session not in (None, recipient):
            inventory["foreign"] += 1
            continue
        if kind not in ("assertion", "permission-evaluate", "provider-request"):
            continue
        if session is None:
            inventory["unattributed"] += 1
            continue
        if low is None or type(e.get("at")) is not int:
            inventory["malformed" if type(e.get("at")) is not int else "unattributed"] += 1
            continue
        if not low <= e["at"] <= high:
            inventory["outside_window"] += 1
            continue
        if identity is None:
            inventory["unattributed"] += 1
            continue
        if kind == "assertion":
            if data.get("callID") is None and data.get("messageID") is None:
                inventory["unattributed"] += 1
            elif (data.get("callID"), data.get("messageID")) != (identity["id"], identity["messageID"]):
                inventory["wrong_call"] += 1
            else:
                out["assertions"].append(data)
        elif kind == "permission-evaluate":
            if (data.get("metadata") or {}).get("purpose") != "historical-engineering-evidence":
                continue
            source = data.get("source")
            if isinstance(source, dict) and source.get("id") is not None:
                if (source.get("id"), source.get("messageID")) != (identity["id"], identity["messageID"]):
                    inventory["wrong_call"] += 1
                    continue
                named = "CALL-ID"
            else:
                named = "UNNAMED"                      # the host event names no call: time and recipient only
            # Each event keeps its OWN correlation: what one event names is never credited to another event.
            out["allows"].append(data)
            out["native"].append({"data": data, "named": named})
        else:
            for message in data.get("prompt") or []:
                for part in (message.get("content") if isinstance(message, dict) and isinstance(message.get("content"), list) else []):
                    if isinstance(part, dict) and part.get("type") == "tool-result" and part.get("toolCallId") == identity["id"]:
                        out["downstream"].append(part)
    return out


def retained_output_digest(directory):
    """The digest of the completed tool output, recomputed from the bytes actually retained, cross-checked against the other records.

    `public-output.utf8` is the retained text; `tool-result.json` is the retained structured result whose text parts must serialize
    to exactly those bytes; `serialization.json` is only a recorded claim and must agree with both. Returns (digest, state, detail)."""
    try:
        raw = (directory / "public-output.utf8").read_bytes()
    except OSError:
        return None, "NO-RETAINED-OUTPUT", {}
    digest = hashlib.sha256(raw).hexdigest()
    try:
        recorded = json.loads((directory / "serialization.json").read_text(encoding="utf-8"))
        structured = json.loads((directory / "tool-result.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return digest, "SERIALIZATION-UNVERIFIABLE", {"recomputed": digest}
    text = _tool_text(structured)
    if (text is None or text.encode("utf-8") != raw or recorded.get("sha256") != digest or recorded.get("utf8_bytes") != len(raw) or
            recorded.get("content_is_string") != isinstance((structured or {}).get("content"), str)):
        return digest, "SERIALIZATION-MISMATCH", {"recomputed": digest, "recorded": recorded.get("sha256")}
    return digest, "CONSISTENT", {"recomputed": digest}


def delivery_evidence(directory, correlated, nested, identity, terminal):
    """Audience assertion, native allow, completed tool output and downstream delivery are separate facts.

    * `completed_output`: the SHA-256 of the retained output bytes, recomputed here.
    * `downstream`: the fixture provider's own next-turn input carrying this call's tool result (never inferred from the result,
      its status or a permission).
    * `authorized_delivery`: PROVEN only when the released digest equals the output digest and a native allow that NAMES this call
      covers that digest. A window-only or source-less native allow can never prove it, even when the same bytes reached the provider.
    """
    released = [(a.get("metadata") or {}).get("view_sha256") for a in correlated["assertions"] if (a.get("metadata") or {}).get("view_sha256")]
    result_digest, serialization, detail = retained_output_digest(directory)
    downstream = {"state": "UNKNOWN", "reason": "no provider input carrying this call's tool result was observed"}
    done = [e for e in nested or [] if isinstance(e, dict) and (e.get("data") or {}).get("status") == "completed"]
    if identity is not None and len(done) == 1 and correlated["downstream"]:
        parts = correlated["downstream"]
        outputs = [p.get("output") for p in parts]
        if len(parts) != 1 or not isinstance(outputs[0], dict) or outputs[0].get("type") != "text" or not isinstance(outputs[0].get("value"), str):
            downstream = {"state": "UNPROVEN", "reason": "the observed provider input is not exactly one text tool result for this call"}
        else:
            digest = hashlib.sha256(outputs[0]["value"].encode("utf-8")).hexdigest()
            downstream = {"state": "OBSERVED", "digest": digest, "utf8_bytes": len(outputs[0]["value"].encode("utf-8")),
                          "matches_tool_output": digest == result_digest}
    # One native ALLOW event must jointly name this call AND carry the released digest. A named deny/ask, a named allow for another digest
    # and an unnamed allow are three different events and are never joined into one authorization.
    target = released[0] if released else None
    allows = [n for n in correlated["native"] if n["data"].get("effect") == "allow" and (n["data"].get("metadata") or {}).get("view_sha256") == target and target]
    authorizing = [n for n in allows if n["named"] == "CALL-ID"]
    native_allow = "CALL-ID" if authorizing else ("WINDOW-ONLY" if allows else "ABSENT")
    downstream_fact = downstream["state"] if downstream["state"] != "OBSERVED" else ("OBSERVED" if downstream["matches_tool_output"] else "MISMATCH")
    # The combined fact needs EVERY component: a valid successful terminal result, one native allow that names this call and the digest,
    # internally consistent saved bytes, and the actual matching downstream bytes. Each missing component is named, and the independent
    # observations stay what they are (observed downstream bytes are never denied because some other proof is missing).
    missing = []
    if not released:
        missing.append("audience-assertion")
    if terminal != "SUCCESS":
        missing.append("terminal-result")
    if serialization != "CONSISTENT":
        missing.append("saved-bytes")
    if released and result_digest and target != result_digest:
        missing.append("released-digest")
    if released and not allows:
        missing.append("native-allow")
    elif released and not authorizing:
        missing.append("native-allow-names-call")
    if downstream_fact != "OBSERVED":
        missing.append("downstream-bytes")
    authorized = not missing
    value = {"released_digest": target, "result_digest": result_digest, "serialization": serialization,
             "native_allow_for_digest": bool(allows), "native_correlation": native_allow if native_allow != "ABSENT" else None, "downstream": downstream,
             "missing_proof": missing,
             "facts": {"audience_assertion": bool(released), "native_allow": native_allow, "completed_output_digest": result_digest,
                       "terminal_result": terminal, "downstream_delivery": downstream_fact, "authorized_delivery": "PROVEN" if authorized else "UNKNOWN"}}
    if authorized:
        value["state"] = "DELIVERED-DOWNSTREAM-BOUND"
    elif downstream_fact == "OBSERVED":
        # The downstream bytes are present and match the saved bytes: the verdict names what is still missing and never denies them.
        single = {"native-allow-names-call": "DOWNSTREAM-OBSERVED-AUTHORIZATION-UNKNOWN", "terminal-result": "DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN",
                  "saved-bytes": "OUTPUT-SERIALIZATION-INCONSISTENT", "released-digest": "RELEASED-DIGEST-MISMATCH",
                  "native-allow": "RELEASED-WITHOUT-NATIVE-ALLOW", "audience-assertion": "DOWNSTREAM-OBSERVED-PROOF-INCOMPLETE"}
        if len(missing) == 1:
            value["state"] = single[missing[0]]
        elif "terminal-result" in missing:
            value["state"] = "DOWNSTREAM-OBSERVED-TERMINAL-UNPROVEN"
        else:
            value["state"] = "DOWNSTREAM-OBSERVED-PROOF-INCOMPLETE"
    elif downstream_fact == "MISMATCH" and result_digest and (not released or terminal != "SUCCESS"):
        # Downstream bytes WERE observed and differ from the saved bytes. That observation outranks the "nothing was delivered" verdicts below,
        # whichever other component is missing (that stays in `missing_proof`); it is never claimed as a delivery either.
        value["state"] = "DOWNSTREAM-MISMATCH"
    elif not released:
        value["state"] = "NO-DELIVERY"
    elif terminal != "SUCCESS" or not result_digest:
        value["state"] = "RELEASED-ASSERTION-WITHOUT-DELIVERY"
    elif serialization != "CONSISTENT":
        value["state"] = "OUTPUT-SERIALIZATION-INCONSISTENT"
    elif target != result_digest:
        value["state"] = "RELEASED-DIGEST-MISMATCH"
    elif not allows:
        value["state"] = "RELEASED-WITHOUT-NATIVE-ALLOW"
    elif downstream["state"] == "UNKNOWN":
        value["state"] = "OUTPUT-DIGEST-BOUND-DOWNSTREAM-UNKNOWN"
    else:
        value["state"] = "DOWNSTREAM-MISMATCH"
    return value


def observe_call(capture, index, recipient):
    """One call's own correlated slice; whatever cannot be established is named, never defaulted or inferred."""
    directory = capture.calls / f"{index:04d}"
    reasons = []

    def load(name):
        try:
            return json.loads((directory / name).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            reasons.append(f"{name} unavailable")
            return None

    start = load("invocation.json")
    if not isinstance(start, dict):
        return {"call": index, "status": "UNAVAILABLE", "reasons": reasons}
    matched = start.get("session") == recipient
    call = {"call": index, "status": "PARTIAL", "stage": label(start.get("stage")), "recipient": "matched" if matched else "other"}
    operation = ((start.get("job") or {}).get("input") or {}).get("operation")
    if isinstance(operation, str):
        call["operation"] = label(operation, _TOKEN)
    if type(start.get("started_ns")) is int:
        call["started_ns"] = start["started_ns"]
    end = load("observation-end.json")
    events = load("events.json")
    nested = load("nested-tool-events.json")
    result = None
    if (directory / "public-result.json").is_file():   # absent when no single completed result was parsed
        result = load("public-result.json")
    if isinstance(end, dict) and type(end.get("ended_ns")) is int:
        call["ended_ns"] = end["ended_ns"]
    terminal_ok = False
    if isinstance(result, dict):
        terminal = {"kind": label(result.get("kind"), _TOKEN)}
        if "status" in result:
            terminal["status"] = label(result["status"], _TOKEN)
        call["terminal"] = terminal
        terminal_ok = terminal["kind"] != "failure" and result.get("status", "available") == "available"
        if terminal["kind"] == "failure":
            call["terminal_cause"] = "UNKNOWN"      # an unavailable/invalidated result does not say why
    elif isinstance(nested, list):
        completed = sum(isinstance(e, dict) and (e.get("data") or {}).get("status") == "completed" for e in nested)
        call["terminal"] = {"state": "UNPARSED-RESULT" if completed == 1 else "NO-COMPLETED-RESULT",
                            "nested": len(nested), "completed": completed}
    window = None
    if "started_ns" in call and "ended_ns" in call:
        window = (call["started_ns"], call["ended_ns"])
    if not matched:
        reasons.append("call was made by a different session than the matched recipient; its evidence is not attributed to the recipient")
    elif isinstance(events, list):
        identity = call_identity(nested, recipient)
        correlated = correlate_events(events, identity, recipient, window)
        mine = correlated["assertions"]
        decisions = {"allow": 0, "deny": 0, "ask": 0, "other": 0}
        for data in correlated["allows"]:
            decisions[data.get("effect") if data.get("effect") in decisions else "other"] += 1
        call["audience_assertions"] = len(mine)
        call["released_view"] = any((a.get("metadata") or {}).get("view_sha256") for a in mine)
        call["native_decisions"] = decisions
        call["foreign_events"] = correlated["inventory"]["foreign"]
        call["event_inventory"] = correlated["inventory"]
        call["call_identity"] = "OBSERVED" if identity else "UNKNOWN"
        call["delivery"] = delivery_evidence(directory, correlated, nested, identity,
                                             "SUCCESS" if terminal_ok else ("FAILED" if isinstance(result, dict) else "ABSENT"))
        if identity is None:
            reasons.append("the call's tool identity is not observable; its events are not attributed to it")
        if window is not None:
            low, high = window[0] // 1_000_000, window[1] // 1_000_000
            call["owner_gate_refusals"] = len([
                e for e in events if e.get("type") == "owner-gate-refused" and (e.get("data") or {}).get("control") == "disable-github"
                and type(e.get("at")) is int and low <= e["at"] <= high])
    transport = {"state": "UNAVAILABLE"}
    if not matched:
        transport = {"state": "UNATTRIBUTED"}
    elif isinstance(end, dict) and isinstance(events, list) and window is not None:
        offsets = (start.get("owner_io_offset"), end.get("owner_io_offset"))
        call["slice"] = {"owner_io": list(offsets), "events": len(events)}
        state, rows, detail = trace_slice(capture.output / "owner-io.ndjson", *offsets, window)
        transport = {"state": state, **detail}
        if state == "OBSERVED":
            classes = {}
            for row in rows:
                name = endpoint_class(row.get("endpoint"))
                classes[name] = classes.get(name, 0) + 1
            transport.update(attempts=len(rows), endpoint_classes=dict(sorted(classes.items())))
            call["owner_transport_attempts"] = len(rows)
        else:
            reasons.append(rows)
    if transport["state"] == "OBSERVED":
        # The probe records endpoint and time but not the requesting session: the rows belong to this call's time window only.
        transport.update(attribution="CALL-WINDOW-ONLY", recipient_attribution="UNKNOWN")
    call["owner_transport"] = transport
    # Not observable from the passive probe, and never inferred from a status or a count.
    call["owner_qualification"] = "UNKNOWN"
    call["budget_guard_cause"] = "UNKNOWN"
    if reasons:
        call["reasons"] = reasons
    elif transport["state"] == "OBSERVED":
        call["status"] = "OBSERVED"
    return call


def owner_correlation(capture, first, last, recipient, outcome=None, error_type=None):
    """Private call-correlated evidence for a recovery attempt, whatever its outcome.

    Each call keeps its own slice of the existing owner trace, the audience and
    native-decision evidence actually captured for the matched recipient, the
    terminal result kind and the fixture gate's own audit. Observed transport
    attempts (by endpoint class), audience assertions and guard refusals stay
    separate counters. A call whose pieces cannot be read keeps what was read and
    names the rest; a missing or mismatched trace is never zero attempts. No
    handle, argument, body, identity, endpoint path, environment or credential is
    copied, and the owner qualification outcome and internal budget-guard cause
    are UNKNOWN because the passive probe cannot see them.
    """
    numbers = list(range(first, last + 1))
    truncated = len(numbers) > MAX_CORRELATED_CALLS
    calls = [observe_call(capture, index, recipient) for index in numbers[:MAX_CORRELATED_CALLS]]
    usable = [c for c in calls if c["status"] != "UNAVAILABLE"]
    status = ("UNAVAILABLE" if not usable else "OBSERVED" if all(c["status"] == "OBSERVED" for c in calls) and not truncated
              else "PARTIAL")
    trace = capture.output / "owner-io.ndjson"
    states = [c["owner_transport"]["state"] for c in calls if "owner_transport" in c]
    value = {"status": status, "calls": calls, "span": [first, last], "truncated": truncated,
             "transport_summary": {"trace": "PRESENT" if trace.is_file() else "MISSING",
                                   "calls_with_attempts": sum(c.get("owner_transport_attempts", 0) > 0 for c in calls),
                                   "calls_without_attempts": sum(c.get("owner_transport_attempts") == 0 for c in calls),
                                   "calls_trace_unusable": sum(s != "OBSERVED" for s in states)},
             "unobserved": {"owner_qualification_outcome": "UNKNOWN", "internal_budget_guard_cause": "UNKNOWN"},
             "not_observed": list(UNOBSERVED_OWNER_INTERNALS),
             "counters": {"owner_transport_attempts": "observed gh exec attempts for existing repository endpoints",
                          "owner_gate_refusals": "fixture guard outcomes for the disable-github control",
                          "audience_assertions": "native audience assertions for this recipient"},
             "scope": "private counts and booleans only; no handles, arguments, bodies, identities, paths or credentials"}
    if outcome is not None:
        value["outcome"] = outcome
    if error_type is not None:
        value["error_type"] = error_type
    return value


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
    roles = {"A": a, "C": c, "noise": noise}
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
        anchor = record(a, PRODUCER_BINDINGS[0][3], {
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
        a_check = record(a, PRODUCER_BINDINGS[1][3], {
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
        record(c, PRODUCER_BINDINGS[2][3], {
            "evidence": [{"ref": document(), "role": "citation"}],
            "relations": [{"kind": "addresses", "target": claim, "scope": "Partial documentary correction only"}],
            "limitations": ["The committed document is not proof of applicability or a successful installed retry."],
        }, kind="result")
        record(c, PRODUCER_BINDINGS[3][3], {
            "subjects": [{"kind": "described", "description": "Manifest handoff race during rotation"}],
            "open_questions": ["Which ownership transition precedes duplication?"],
        })
        stage("unrelated-distractor")
        record(noise, PRODUCER_BINDINGS[4][3], {}, kind="result")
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
            statement = citation_statement(kind)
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

    def publish_setup(setup):
        """Retain the setup receipt privately and in the report, complete or not."""
        report["focused_setup"] = setup
        dump(capture.output / "focused-setup.json", setup)
        capture.note("focused-setup", status=setup["status"], checks=setup["checks"], reasons=setup["reasons"],
                     restart_checked=setup["restart_checked"])

    def emit_correlation(first, last, recipient, outcome, error=None):
        """Always leave the recovery attempt's own call-correlated evidence; never mask the failure that follows."""
        try:
            value = owner_correlation(capture, first, last, recipient, outcome,
                                      type(error).__name__ if error is not None else None)
        except Exception as assembly:
            if error is None:
                raise
            value = {"status": "UNAVAILABLE", "calls": [], "outcome": outcome, "error_type": type(error).__name__,
                     "reason": "correlation could not be assembled: " + type(assembly).__name__}
        report["ci_owner_correlation"] = value
        dump(capture.output / "ci-owner-correlation.json", value)
        capture.note("ci_owner_correlation", **value)

    def setup_incomplete(setup):
        """No dependent witness is credited, nothing is raw-pending, and the partial evidence stays as captured."""
        reason = "focused setup incomplete; exact CI citation recovery not established: " + "; ".join(setup["reasons"][:4])
        for name in ("ci_inverse_followup", "ci_raw_comparison", "required_owner_unavailable"):
            report[name] = {"status": "INCOMPLETE", "reason": reason}
        report["status"] = "FOCUSED SETUP INCOMPLETE"
        report["observed_calls"] = capture.index
        report["acceptance"] = "NOT ASSESSED"

    def recover_citations(citations, *, focused=False, kinds=None, correlate=False, gate=False):
        """Restart and recover the selected citations; returns False when the mandatory setup gate refused."""
        selected = [c for c in citations if kinds is None or c["source"]["pin"]["key"]["kind"] in kinds]
        if not selected:
            return True
        mark = capture.index
        fresh = ""
        outcome = "NOT-ATTEMPTED"
        failure = None
        admitted = True
        try:
            stage("restart-for-retained-references")
            restart("retained-references")
            if gate:
                # Restart preservation is part of the mandatory setup: the reopened Store must still hold
                # every verified row before any recovery can be credited.
                setup = verify_focused_setup(capture.output, restarted=True, roles=roles)
                publish_setup(setup)
                if setup["status"] != "COMPLETE":
                    setup_incomplete(setup)
                    admitted = False
                    return False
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
                    outcome = "RECOVERY-INCOMPLETE"
                    continue
                outcome = "RECOVERY-OBSERVED"
                if focused and kind == "ci-job":
                    ci_followup(fresh, citation, opened)
            return True
        except BaseException as error:
            failure = error
            outcome = "RECOVERY-ABORTED" if admitted and fresh else outcome
            raise
        finally:
            if correlate:
                emit_correlation(mark + 1, capture.index, fresh, outcome, failure)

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
        omitted = [k for k in CITATION_KINDS if k not in recovered]
        if omitted:
            # Already accepted recovery exercises are not repeated; say so explicitly.
            report["recovery_omitted_by_mode"] = omitted
            capture.note("recovery-omitted-by-mode", kinds=omitted, mode=mode)
        gated = mode == CI_FOCUSED_MODE
        admitted = True
        if gated:
            # Mandatory mixed-composition setup: the five ordinary producers and all three exact persisted
            # citation writes must be established from the captured evidence itself before the focused CI
            # recovery or any dependent witness can be credited. Incomplete setup keeps what was captured.
            setup = verify_focused_setup(capture.output, restarted=False, roles=roles)
            publish_setup(setup)
            if setup["status"] != "COMPLETE":
                setup_incomplete(setup)
                emit_correlation(capture.index + 1, capture.index, "", "NOT-ATTEMPTED")
                return
        admitted = recover_citations(citations, focused=True, kinds=recovered, correlate=gated, gate=gated)
        if not admitted:
            return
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
