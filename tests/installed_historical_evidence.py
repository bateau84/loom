"""Installed historical evidence qualification on isolated OpenCode 2.4.2.

Only the local external model is scripted. Real registered Loom tools author
five records in four native children, then discover and read their bounded
historical projections. The fixture does not reproduce private originals,
qualify protected cross-Session raw release, or run an Evaluator.
"""
from __future__ import annotations

import argparse
import base64
from contextlib import closing
import hashlib
from html import unescape
import json
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
import time
from urllib.parse import quote
from urllib.request import Request

from installed_host_smoke import PrivateHost, installed_plugin_inventory, isolated_environment, require
from installed_instruction_variants import verify_host_version
from installed_learning_stage4 import assert_driver_invocations
from installed_retrospective_populations import (
    assert_population_original, assert_population_pages, assert_population_renderings,
    assert_population_setup_effects, assert_population_stable, prepare_population, read_population_pages,
)
from installed_native_review import ReviewScenario
from installed_original_sources import (
    exercise_original_negatives, inspect_original_fragments, inspect_original_population,
    inspect_original_restart, install_source_owner, prepare_original_population,
)
from installed_questions import audit_session, event_count, events, idle, request, result_value
from native_review_oracle import call_key


from host_versions import HOST_VERSION as HOST, SDK_VERSION
UPSTREAM = "a6b15d33daf6ab7d35569f6d711fdb630b9f04e7"
DIRECT_CHILDREN = 261
MAX_RESPONSE_BYTES = 262144
CHECKS = {
    "historical-complete-direct-child-traversal",
    "exact-five-records-four-source-sessions",
    "native-dispatch-projection-and-source-pins",
    "own-context-exact-original-and-part-pin",
    "selective-native-field-disclosure",
    "cross-session-and-export-raw-release-blocked",
    "revoked-discovery-inspection-disclosure-and-file-read-denied",
    "source-change-and-cursor-scope-denied",
    "native-inline-and-split-export-normalization",
    "layered-history-top-down-selective-original",
    "layered-history-discovery-outside-overview",
    "layered-history-shared-document-and-dashboard",
    "layered-history-derived-source-and-scope-denials",
    "connected-history-owner-relations-and-frozen-review-scope",
    "frozen-population-preview-freeze-and-preparation",
    "frozen-population-complete-membership-and-shared-inspection",
    "frozen-population-native-source-denials",
    "frozen-population-restart-and-late-associations",
    "frozen-original-source-native-and-external-read",
    "frozen-original-source-bounded-readback",
    "frozen-original-source-identity-and-denial-controls",
    "frozen-original-source-restart",
    "historical-sources-unchanged-and-no-evaluator-effects",
}


def encoded(value) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def assert_evidence_permission_denial(denial: dict, resource: str, protected_values: list[str]) -> None:
    """Require the intended native denial and inspect what it returned."""
    error = denial.get("error")
    blocked = error.get("error") if isinstance(error, dict) else None
    require(denial.get("status") == "error" and isinstance(blocked, dict)
            and blocked.get("_tag") == "Permission.BlockedError" and blocked.get("permission") == "read"
            and resource in blocked.get("resources", [])
            and any(isinstance(rule, dict) and rule.get("action") == "read"
                    and rule.get("resource") == resource and rule.get("effect") == "deny"
                    for rule in blocked.get("rules", [])),
            "Native evidence denial did not enforce the expected read resource")
    # execute.after also carries the caller's original input. A searched marker
    # there is not a source disclosure. Inspect both complete returned surfaces,
    # including nested diagnostics and any nested field itself named "input".
    response = {key: denial[key] for key in ("result", "error") if key in denial}
    require(not any(value in encoded(response) for value in protected_values),
            "Denied evidence response disclosed protected source content")


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify_candidate(args, repo: Path) -> dict:
    head = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    require(head == args.expect_head, "Historical evidence source differs from the exact candidate head")
    require(not subprocess.check_output(["git", "-C", str(repo), "status", "--porcelain"], text=True).strip(),
            "Installed historical qualification requires a clean exact source candidate")
    inventory = installed_plugin_inventory(args.artifact.resolve(), args.plugin.resolve(), args.expect_plugin_version, SDK_VERSION)
    runtime = {"server.ts", *(str(path.relative_to(repo)) for path in (repo / "src").rglob("*") if path.is_file())}
    installed = {"server.ts", *(str(path.relative_to(args.plugin.resolve()))
                               for path in (args.plugin.resolve() / "src").rglob("*") if path.is_file())}
    require(runtime == installed, "Installed candidate has missing or additional runtime files")
    with tarfile.open(args.artifact, "r:gz") as archive:
        packed = {item.name.removeprefix("package/") for item in archive.getmembers() if item.isfile()
                  and (item.name == "package/server.ts" or item.name.startswith("package/src/"))}
        require(runtime == packed, "Packed candidate has missing or additional runtime files")
        for name in sorted(runtime):
            member = archive.extractfile("package/" + name)
            require(member is not None and member.read() == (repo / name).read_bytes()
                    == (args.plugin / name).read_bytes(), "Packed, installed and checked-in runtime differ: " + name)
    return {"source_head": head, "candidate": inventory, "runtime_files_checked": len(runtime),
            "runtime_sha256": {name: sha(repo / name) for name in sorted(runtime)}}


def synthetic_transfer(host, owned: set[str], method: str, path: str, body=None):
    """Only unsanitized export/import of this disposable fixture's synthetic IDs.

    This deliberately does not widen installed_questions.request, and is never
    a Loom source adapter. Native HTTP is the independent source-owner oracle.
    """
    exports = {f"/api/experimental/session/{session}/export?sanitize=false" for session in owned}
    is_import = method == "POST" and path == "/api/experimental/session/import" and isinstance(body, dict)
    require((method == "GET" and path in exports)
            or (is_import and body.get("info", {}).get("id") in owned),
            "Synthetic source oracle attempted an unowned transfer endpoint")
    token = base64.b64encode(f"opencode:{host.password}".encode()).decode()
    req = Request(host.url + path, data=None if body is None else encoded(body).encode(), method=method,
                  headers={"Authorization": "Basic " + token, "Content-Type": "application/json"})
    with host.opener.open(req, timeout=30) as response:
        raw = response.read(16 * 1024 * 1024 + 1)
    require(len(raw) <= 16 * 1024 * 1024, "Synthetic transfer exceeded its bounded response")
    value = json.loads(raw)
    return value.get("data", value) if isinstance(value, dict) else value


def native_export(host, owned: set[str], session: str) -> dict:
    value = synthetic_transfer(host, owned, "GET", f"/api/experimental/session/{session}/export?sanitize=false")
    require(isinstance(value, dict) and value.get("info", {}).get("id") == session
            and isinstance(value.get("messages"), list), "Native export returned the wrong synthetic source")
    return value


def tool_parts(exported: dict) -> dict[tuple[str, str], dict]:
    result = {}
    for message in exported["messages"]:
        if message.get("type") != "assistant":
            continue
        for part in message.get("content", []):
            if part.get("type") != "tool":
                continue
            key = (message["id"], part["id"])
            require(key not in result, "Native export contains a duplicate exact tool-part identity")
            result[key] = part
    return result


def import_inline_control(host, owned: set[str], project: Path, source: dict) -> dict:
    """Public import writes inline messages; only the later physical oracle proves it."""
    info = json.loads(encoded(source["info"]))
    info["id"] = "ses_" + secrets.token_hex(12)
    info["title"] = "Synthetic imported transcript; no dispatch executed by this Session"
    for key in ("parentID", "fork", "revert"):
        info.pop(key, None)
    messages = []
    for original in source["messages"]:
        if original.get("type") != "assistant" or not any(
                part.get("type") == "tool" and part.get("name") == "subagent"
                for part in original.get("content", [])):
            continue
        message = json.loads(encoded(original))
        message["id"] = "msg_" + secrets.token_hex(12)
        messages.append(message)
    require(len(messages) == 4, "Expected four completed native dispatch messages for inline import")
    owned.add(info["id"])
    imported = synthetic_transfer(host, owned, "POST", "/api/experimental/session/import",
                                  {"info": info, "messages": messages, "location": {"directory": str(project)}})
    require(imported.get("id") == info["id"], "Native import did not retain the exact synthetic Session ID")
    exported = native_export(host, owned, info["id"])
    require(exported["messages"] == messages, "Supported export changed imported normalized messages")
    return exported


def physical_generation_oracle(database: Path, split: dict, inline: dict) -> dict:
    """Read-only, stopped-host physical assertion; never used by a runtime reader."""
    require(database.is_file(), "Isolated native database missing for physical storage assertion")
    checks = []
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        for generation, exported in (("split", split), ("inline", inline)):
            session = exported["info"]["id"]
            selected = {message: [] for message, _ in tool_parts(exported)}
            for message in exported["messages"]:
                if message["id"] in selected:
                    selected[message["id"]] = message["content"]
            require(selected, "Generation oracle has no exact tool-bearing messages")
            total_inline = total_split = 0
            for message, expected in selected.items():
                rows = db.execute("SELECT data FROM session_message WHERE session_id=? AND id=? AND type='assistant'",
                                  (session, message)).fetchall()
                require(len(rows) == 1, "Physical oracle found a missing or foreign exact message")
                embedded = json.loads(rows[0][0]).get("content", [])
                parts = [json.loads(row[0]) for row in db.execute(
                    "SELECT data FROM session_part WHERE session_id=? AND message_id=? ORDER BY ordinal", (session, message))]
                require(isinstance(embedded, list), "Physical inline content is not a list")
                if generation == "inline":
                    require(embedded and not parts, "Public import did not produce actual inline-only storage")
                else:
                    require(parts and not embedded, "Native activity did not produce actual split-only storage")
                require((parts if parts else embedded) == expected,
                        "Physical native parts disagree with the supported normalized export")
                total_inline += len(embedded)
                total_split += len(parts)
            checks.append({"generation": generation, "session_id": session, "messages": len(selected),
                           "inline_parts": total_inline, "split_parts": total_split,
                           "exact_export_content_equal": True})
    return {"status": "PASS", "oracle": "isolated-stopped-host-read-only", "populations": checks,
            "split_configuration": "experimental.part_rows=true; not the 2.3.0 default"}


def assert_read_only_effects(observed: list[dict], readers: set[str], plans: list[dict]) -> dict:
    """A known caller is insufficient: reconcile each exact scripted invocation."""
    requests = [event["data"] for event in observed if event["type"] == "model-request"]
    require(requests and all(item.get("sessionID") in readers and item.get("agent") == "general"
            and item.get("model", {}).get("providerID") == "question-fixture" for item in requests),
            "Historical reading caused a non-reader or external model request")
    require(not any(event["type"] == "tool-before" and event["data"].get("tool") not in
                    ("execute", "loom_trace", "loom.trace", "loom_record", "loom.record", "loom_history", "loom.history") for event in observed),
            "Historical reading invoked an unexpected tool or native dispatch")
    require(not any(event["type"] == "native-event" and
                    (event["data"].get("type") in ("session.created", "session.synthetic")
                     or event["data"].get("data", {}).get("item", {}).get("type") == "synthetic")
                    for event in observed), "Historical reading created or resumed a recipient Session")
    require(not any(event["type"] == "provider-inputs" and event["data"].get("notices") for event in observed),
            "Historical reading generated a provider resume notice")
    for event in observed:
        if event["type"] == "tool-before" and event["data"].get("tool") in ("loom_record", "loom.record"):
            require(event["data"].get("input", {}).get("operation") == "query",
                    "Historical read phase mutated a Loom record")
        if event["type"] == "tool-before" and event["data"].get("tool") in ("loom_history", "loom.history"):
            require(event["data"].get("input", {}).get("operation") in
                    ("read", "preview-population", "population", "population-source"),
                    "Historical read phase attempted a non-read history operation")
    return {**assert_driver_invocations(observed, plans), "evaluator_dispatches": 0,
            "historical_recipient_requests": 0, "instruction_mutations": 0,
            "qualification": "local scripted provider only; genuine Evaluator reasoning remains UNPROVEN"}


def assert_exact_field_envelope(response_text: str, expected_fields: dict, native_status: str) -> dict:
    """Check the complete serialized tool return, not only its selected fields."""
    envelope = json.loads(response_text)
    require(isinstance(envelope, dict) and set(envelope) == {"result"},
            "Exact source returned an unexpected outer response field")
    source = envelope["result"]
    require(isinstance(source, dict) and set(source) == {
        "format", "session_id", "source", "source_sha256", "messages_sha256", "coverage",
        "identity", "status", "part", "fields", "gaps", "note", "namespace",
    }, "Exact source returned information outside the permitted response envelope")
    require(source["status"] == "resolved" and source["gaps"] == []
            and source["fields"] == expected_fields, "Exact source changed or widened selected native fields")
    require(set(source["identity"]) == {"session_id", "message_id", "part_id"}
            and set(source["part"]) == {"part_sha256"}, "Exact source disclosed unselected part metadata")
    require(set(source["coverage"]) == {"full_history", "authenticity", "location_verified", "detail"}
            and set(source["namespace"]) == {"project_id", "workspace_id", "native_store_identity"},
            "Exact source disclosed unexpected coverage or namespace metadata")
    outside_fields = dict(envelope)
    outside_fields["result"] = {key: value for key, value in source.items() if key != "fields"}
    require(json.dumps(native_status) not in encoded(outside_fields),
            "Native lifecycle status appeared outside the selected fields")
    return {"complete_serialized_response_checked": True, "selected_fields": sorted(expected_fields),
            "unselected_inventory_metadata": "absent", "resolution_status": source["status"]}


def assert_history_navigation(overview: dict, expanded: dict, exact: dict, original: dict) -> dict:
    """Compare actual navigation output with the separately observed authored record."""
    require(overview.get("format") == expanded.get("format") == "loom-engineering-history/v1",
            "History navigation did not use the shared representation")
    require(overview.get("scope") == expanded.get("scope") == {"action_id": original["action_id"]}
            and overview.get("store_id") == expanded.get("store_id")
            and isinstance(overview.get("store_id"), str), "History changed its authorized source namespace")
    require(overview.get("intended_plan") is None and expanded.get("intended_plan") is None,
            "Unplanned history invented a Plan")
    for view in (overview, expanded):
        require(view.get("boundary", {}).get("live") is True
                and "not a frozen retrospective population" in view["boundary"].get("membership", "")
                and view.get("totals", {}).get("verified_outcomes") is None
                and view["totals"].get("native_dispatches") is None,
                "History promoted authored claims or missing native evidence into verified facts")
        require({"ledger-coverage-only", "native-originals-unavailable", "live-not-frozen"}
                <= {item["code"] for item in view.get("coverage", {}).get("gaps", [])},
                "History omitted its source or frozen-population qualifications")
    selected = [item for item in overview.get("highlights", []) if item["source"]["record_id"] == original["id"]]
    require(len(selected) == 1 and selected[0].get("excerpt") == original["data"]["statement"],
            "Top-down overview did not expose the original failure claim")
    subject = selected[0]
    require(expanded.get("selected_branch", {}).get("ref") == subject["branch_ref"]
            and overview["boundary"]["observed_through"] == expanded["boundary"]["observed_through"],
            "Selective history expansion changed branch identity or append boundary")
    require(any(item["source"]["record_id"] == original["id"] for item in expanded.get("records", [])),
            "Selected history branch omitted its original failure record")
    require(subject.get("meaning") == "authored" and subject.get("verification") == "authored claim; not independently verified",
            "Original failure claim became a host-verified diagnosis")
    source = subject["source"]
    require(source.get("query") == {"operation": "query", "action_id": original["action_id"],
                                   "source_session_id": original["session_id"], "record_id": original["id"]},
            "History original request lost the separately authorized source Session")
    require(source.get("sha256") == hashlib.sha256(encoded(original).encode()).hexdigest(),
            "History original fingerprint does not identify the observed authored record")
    items = exact.get("items", [])
    require(len(items) == 1 and {key: value for key, value in items[0].items() if key != "sequence"} == original,
            "History source request did not return the exact original authored record")
    return {"scope": overview["scope"], "source_store_id": overview["store_id"],
            "selected_record_id": original["id"], "selected_branch_ref": subject["branch_ref"],
            "observed_through": overview["boundary"]["observed_through"], "supported_reads": 3,
            "preknown_child_or_record_ids_supplied": False, "selection_basis": "original failure marker in returned highlights",
            "qualification": "controlled installed mechanics; no unfamiliar-model or private-history acceptance"}


def assert_history_discovery(overview: dict, discovery: dict, expanded: dict, exact: dict, original: dict) -> dict:
    """Require a hidden original, a content-selected result, and actual nested navigation."""
    require(original["id"] not in encoded(overview) and overview.get("coverage", {}).get("branches_omitted", 0) > 0,
            "Discovery fixture did not place its target outside the initial overview")
    require(discovery.get("mode") == "discovery" and discovery.get("selection", {}).get("match")
            and not any(key in discovery["selection"] for key in ("source_session_id", "record_id", "branch_ref")),
            "Selective discovery used preknown target identities instead of the question terms")
    for view in (discovery, expanded):
        require(view.get("format") == overview.get("format") == "loom-engineering-history/v1"
                and view.get("scope") == overview.get("scope") == {"action_id": original["action_id"]}
                and view.get("store_id") == overview.get("store_id")
                and view.get("boundary", {}).get("observed_through") == overview["boundary"]["observed_through"],
                "Selective discovery changed the namespace, scope or append boundary")
    matches = [item for item in discovery.get("records", []) if item["source"]["record_id"] == original["id"]]
    require(len(matches) == 1 and discovery.get("coverage", {}).get("matching_records") == 1,
            "Selective discovery did not return the exact matching original")
    subject = matches[0]
    require(expanded.get("selected_branch", {}).get("ref") == subject["branch_ref"]
            and expanded.get("ancestors") and expanded.get("intended_plan") is None
            and any(item["source"]["record_id"] == original["id"] for item in expanded.get("records", [])),
            "Selected discovery branch lost its nested ancestry or returned unrelated current context")
    require(subject.get("excerpt") == original["data"]["statement"] and subject.get("meaning") == "authored"
            and subject.get("verification") == "authored claim; not independently verified",
            "Selective history changed or certified the authored finding")
    require(subject["source"].get("query") == {"operation": "query", "action_id": original["action_id"],
            "source_session_id": original["session_id"], "record_id": original["id"]}
            and subject["source"].get("sha256") == hashlib.sha256(encoded(original).encode()).hexdigest(),
            "Selective history lost original identity, permission scope or digest")
    require(len(exact.get("items", [])) == 1
            and {key: value for key, value in exact["items"][0].items() if key != "sequence"} == original,
            "Selective history source request did not return the exact original")
    return {"target_absent_from_overview": True, "preknown_child_or_record_ids_supplied": False,
            "scope": overview["scope"], "selected_record_id": original["id"], "supported_reads": 4,
            "observed_through": overview["boundary"]["observed_through"], "ancestor_count": len(expanded["ancestors"]),
            "qualification": "controlled installed selective retrieval; not unfamiliar-agent comprehension or a speed claim"}


def assert_history_renderings(view: dict, markdown: str, html: str) -> dict:
    require(markdown.startswith("# Engineering history\n") and html.startswith("<!doctype html>"),
            "History did not return the requested document/dashboard formats")
    included = {record["source"]["record_id"]: record for record in [*view["highlights"], *view["records"]]}
    references = {view["store_id"], *(record["source"]["record_id"] for record in included.values()),
                  *(record["source"]["sha256"] for record in included.values()),
                  *(branch["ref"] for branch in view["branches"])}
    for text in (markdown, html):
        require(all(reference in text for reference in references),
                "A history rendering omitted or changed shared source or navigation identities")
        require(all(item["code"] in text for item in view["coverage"]["gaps"]),
                "A history rendering omitted shared coverage qualifications")
        require("not a frozen retrospective selection" in text
                and "authored claim; not independently verified" in text,
                "A history rendering promoted a live read or authored claim")
    require("<details" in html and "<summary" in html and "default-src 'none'" in html
            and "<script" not in html, "History dashboard introduced active fetching or lost native disclosure controls")
    return {"shared_record_identities": len(included), "shared_branch_references": len(view["branches"]),
            "coverage_codes_preserved": len(view["coverage"]["gaps"]), "network_or_script_capability": False,
            "qualification": "actual installed rendered text; visual and keyboard usability checked separately"}


def prepare_connected_history(scenario, requester: str) -> dict:
    """Author a separate, modest no-Plan population through registered owners."""
    action = scenario.invoke(requester, "action", {"operation": "create", "title": "Synthetic connected test correction",
        "goal": "Follow explicit relationships while keeping the historical cause and whole release acceptance unproven."})
    claims = [
        ("finding", "concern", None, "CEDAR_187: the first a1 CI assertion failed; the original scheduling order was not captured."),
        ("diagnosis", "assessment", "inconclusive", "A stale-index defect is a candidate interpretation; the original cause remains unproven."),
        ("rerun", "qa", "pass", "The unchanged a1 rerun passed; this does not establish why its predecessor failed."),
        ("correction", "result", None, "The b2 test-only correction controls the old-row and replacement-row ordering."),
        ("assessment", "assessment", "pass", "The scoped b2 assessment reports both controlled checks passed; complete release acceptance is excluded."),
        ("merge", "result", None, "The corrected b2 tree was merged; delivery does not establish full release acceptance."),
        ("release", "concern", None, "Overall issue 182 still requires the installed release matrix, migration, cancellation and repair checks."),
        ("unrelated", "result", None, "An unlinked formatter check in the same Session also passed on b2."),
    ]
    records = {}
    for key, kind, verdict, statement in claims:
        records[key] = scenario.invoke(requester, "record", {"operation": "add", "action_id": action["id"],
            "kind": kind, "statement": statement, "evidence_ids": [], **({"verdict": verdict} if verdict else {})})
    unrelated = records.pop("unrelated")
    objective = scenario.invoke(requester, "objective", {"operation": "create", "source_type": "ledger-record",
        "source_id": records["finding"]["id"], "label": "Qualify the bounded test correction"})
    links = {}
    for key, phase, related, extra in (
        ("finding", "environment-failure", None, {}),
        ("diagnosis", "coordination", "finding", {"confidence": "uncertain",
            "note": "Candidate diagnosis only; the original scheduling order was not captured."}),
        ("rerun", "verification", "diagnosis", {"assessment": "pass", "relation": "contests"}),
        ("correction", "coordination", "finding", {"relation": "addresses"}),
        ("assessment", "verification", "correction", {"assessment": "pass", "relation": "assesses"}),
        ("merge", "outcome", "correction", {"assessment": "pass"}),
        ("release", "coverage-gap", "assessment", {"gap_reason": "missing-source",
            "note": "The bounded assessment does not cover the remaining release requirements."}),
    ):
        links[key] = scenario.invoke(requester, "objective", {"operation": "link", "objective_id": objective["id"],
            "phase": phase, "source_type": "ledger-record", "source_id": records[key]["id"],
            **({"related_sequence": links[related]["sequence"]} if related else {}), **extra})

    def review(request_id, member_id, record, digest, prior=None, rechecks=None):
        return {"format": "loom-review-request/v1", "request_id": request_id,
            "mandate": {"question": "Assess only the exact synthetic " + member_id + " artifact.",
                "dimensions": ["test correctness"], "criteria": [{"text": "Keep historical cause unproven.", "source_ref": record["id"]}],
                "mode": "independent-recheck" if prior else "independent",
                "inclusions": [member_id], "exclusions": ["complete issue 182 release acceptance", "original a1 execution order"]},
            "intended_recipient": {"agent": "reviewer", "session_id": None},
            "members": [{"member_id": member_id, "work_ref": None, "producing_attempt_refs": [],
                "artifact_refs": [{"locator": "fixture://connected/" + member_id,
                    "version": {"kind": "sha256", "value": digest * 64}, "content_ref": None}],
                "prior_review_request_id": prior, "membership_source_refs": [record["id"]],
                "gaps": [{"reason": "source-missing", "source_ref": None}]}], "rechecks": rechecks or []}

    initial = review("connected-initial-" + secrets.token_hex(8), "a1-test", records["finding"], "a")
    require(scenario.invoke(requester, "review", {"operation": "freeze", "request": initial})["status"] == "created",
            "Installed connected fixture did not freeze the original request")
    finding = scenario.invoke(requester, "review", {"operation": "relate", "request_id": initial["request_id"],
        "relationship": "finding", "source_record_id": records["finding"]["id"], "member_ids": ["a1-test"]})
    correction = scenario.invoke(requester, "review", {"operation": "relate", "request_id": initial["request_id"],
        "relationship": "correction", "source_record_id": records["correction"]["id"], "member_ids": ["a1-test"], "supersedes": finding["id"]})
    scoped = review("connected-scoped-" + secrets.token_hex(8), "b2-test", records["correction"], "b", initial["request_id"],
        [{"request_id": initial["request_id"], "finding_ids": [correction["id"]]}])
    require(scenario.invoke(requester, "review", {"operation": "freeze", "request": scoped})["status"] == "created",
            "Installed connected fixture did not freeze the scoped recheck")
    inspected = scenario.invoke(requester, "review", {"operation": "relate", "request_id": scoped["request_id"],
        "relationship": "claimed-inspected", "source_record_id": records["assessment"]["id"], "member_ids": ["b2-test"]})
    relationships = {"finding": finding, "correction": correction, "claimed-inspected": inspected}
    require(all(item.get("status") == "created" and isinstance(item.get("id"), str) for item in relationships.values())
            and len({item["id"] for item in relationships.values()}) == 3,
            "Installed connected fixture did not register three distinct evidence relationships")
    # These are new, explicit requests to examine a prior review. They have not
    # produced a finding, correction, inspection or native review invocation.
    # More than five applicable owners exercises the bounded group continuation.
    pending = []
    for index in range(5):
        request = review("connected-pending-" + secrets.token_hex(8), "prior-review-" + str(index),
                         records["correction"], "c", scoped["request_id"])
        request["mandate"].update(question="Pending comparison of the exact prior scoped review; no assessment has occurred.",
                                  mode="independent", criteria=[{"text": "Keep requested scope distinct from inspection.",
                                                                "source_ref": scoped["request_id"]}])
        request["members"][0].update(artifact_refs=[], membership_source_refs=[])
        require(scenario.invoke(requester, "review", {"operation": "freeze", "request": request})["status"] == "created",
                "Installed connected fixture did not freeze an explicit pending prior-review request")
        pending.append(request)
    return {"action": action, "objective": objective, "records": records, "unrelated": unrelated,
            "reviews": [initial, scoped, *pending], "requester": requester, "review_relationships": relationships,
            "correction_relationship": correction["id"]}


def assert_connected_history(discovery, connected, first_page, continuation, markdown, html, fixture, owner_continuations) -> dict:
    """Check the new path against independent setup receipts, without graph/DB access."""
    originals = {item["id"]: item for item in fixture["records"].values()}
    require(discovery.get("mode") == "discovery" and discovery.get("selection", {}).get("match") == "CEDAR_187"
            and len(discovery.get("records", [])) == 1
            and discovery["records"][0]["source"]["record_id"] == fixture["records"]["finding"]["id"],
            "Connected discovery did not select the finding from its question terms")
    seed = discovery["records"][0]
    require(seed.get("trajectory") == connected.get("navigation", {}).get("repeat")
            and connected.get("mode") == "trajectory" and not connected.get("highlights") and not connected.get("branches"),
            "Connected navigation did not follow the ready focused trajectory request")
    for view in (connected, first_page, continuation):
        require(view.get("scope") == {"action_id": fixture["action"]["id"]} and view.get("intended_plan") is None
                and view.get("totals", {}).get("verified_outcomes") is None and view["totals"].get("native_dispatches") is None
                and all(item.get("work_ref") is None for item in view.get("records", [])),
                "Connected no-Plan history invented work provenance or verified acceptance")
        for item in view["records"]:
            original = originals.get(item["source"]["record_id"])
            require(original is not None and item["source"].get("sha256") == hashlib.sha256(encoded(original).encode()).hexdigest()
                    and item.get("excerpt") == original["data"]["statement"] and item.get("meaning") == "authored"
                    and item["source"].get("query") == {"operation": "query", "action_id": fixture["action"]["id"],
                        "source_session_id": original["session_id"], "record_id": original["id"]},
                    "Connected history lost an original, admitted unrelated work, or changed an authored claim")
    require({item["source"]["record_id"] for item in connected["records"]} == set(originals),
            "Connected history omitted an applicable authored original")
    selected = {item["source"]["record_id"]: item["ref"] for item in connected["records"]}
    objectives = connected.get("connections", {}).get("objectives", [])
    require(len(objectives) == 1 and objectives[0]["objective"]["id"] == fixture["objective"]["id"]
            and objectives[0].get("links_omitted") == 0
            and any(item.get("source_id") == fixture["records"]["diagnosis"]["id"] and item.get("confidence") == "uncertain"
                    for item in objectives[0].get("links", [])),
            "Connected history lost the existing objective owner or promoted a candidate diagnosis")
    for kind, source, target in (("addresses", "correction", "finding"), ("assesses", "assessment", "correction")):
        require(any(edge.get("kind") == kind and edge.get("from") == selected[fixture["records"][source]["id"]]
                    and edge.get("to") == selected[fixture["records"][target]["id"]] and edge.get("meaning") == "authored"
                    and edge.get("provenance", {}).get("author_session") == fixture["requester"]
                    for edge in connected.get("relationships", [])), "Connected history lost an attributed exact typed relationship")
    roots = {"connected": connected, "first_page": first_page, "continuation": continuation}
    review_pages = {}
    for label, root in roots.items():
        pages = owner_continuations.get(label)
        require(isinstance(pages, list), "Connected owner continuation receipts are missing")
        prior, groups, seen = root, list(root["connections"]["reviews"]), set()
        for page in pages:
            request = prior.get("navigation", {}).get("next_connections")
            require(isinstance(request, dict) and isinstance(request.get("connection_cursor"), str)
                    and page.get("navigation", {}).get("repeat") == request
                    and {key: value for key, value in request.items() if key != "connection_cursor"} == root["navigation"]["repeat"],
                    "Connected owner continuation lost its ready cursor, selectors or boundary")
            cursor = request["connection_cursor"]
            require(cursor not in seen, "Connected owner continuation repeated a cursor")
            seen.add(cursor)
            require(page.get("mode") == "connections" and page.get("scope") == root["scope"]
                    and page.get("store_id") == root["store_id"]
                    and all(page.get(key) == [] for key in ("records", "highlights", "branches", "relationships"))
                    and page.get("connections", {}).get("coverage", {}).get("page") == "groups"
                    and page["connections"].get("context") == {"record_refs": [record["ref"] for record in root["records"]],
                                                               "read": root["navigation"]["repeat"]}
                    and all(page.get("boundary", {}).get(key) == root.get("boundary", {}).get(key)
                            for key in ("observed_through", "owners", "owner_version"))
                    and page["navigation"].get("next_records") is None and page["navigation"].get("next_branches") is None,
                    "Connected owner continuation repeated source bodies or changed its exact selected context")
            groups.extend(page["connections"]["reviews"])
            prior = page
        require(prior.get("navigation", {}).get("next_connections") is None,
                "Connected owner continuation stopped before its returned terminal page")
        ids = [group["request"]["request_id"] for group in groups]
        applicable = any(record["source"]["record_id"] in {fixture["records"][key]["id"] for key in ("finding", "correction", "assessment")}
                         for record in root["records"])
        expected_ids = {review["request_id"] for review in fixture["reviews"]} if applicable else set()
        require(len(ids) == len(set(ids)) and set(ids) == expected_ids,
                "Connected owner continuation omitted, duplicated or added an inapplicable review")
        returned = 0
        for page in [root, *pages]:
            returned += len(page["connections"]["reviews"])
            require(len(page["connections"]["reviews"]) <= 5
                    and page["connections"]["coverage"].get("reviews_omitted") == len(expected_ids) - returned,
                    "Connected owner coverage does not account for the remaining exact review population")
        review_pages[label] = {group["request"]["request_id"]: group for group in groups}
    reviews = review_pages["connected"]
    require(set(reviews) == {item["request_id"] for item in fixture["reviews"]}, "Connected history lost its applicable review owners")
    require(len(reviews) > 5 and owner_continuations["connected"] and owner_continuations["first_page"],
            "Connected fixture did not exercise bounded review fan-out")
    expected_basis = {review["request_id"]: {} for review in fixture["reviews"]}
    initial, scoped = fixture["reviews"][:2]
    for kind, source_key, request in (("finding", "finding", initial), ("correction", "correction", initial),
                                      ("claimed-inspected", "assessment", scoped)):
        source, receipt = fixture["records"][source_key], fixture["review_relationships"][kind]
        # All these setup writes use the same native requester and agent. Their
        # actual authored source receipts independently identify that producer.
        expected = {"format": "loom-review-relationship/v1", "id": receipt["id"], "request_id": request["request_id"],
            "relationship": kind, "source_record_id": source["id"], "member_ids": [request["members"][0]["member_id"]],
            "author": {"session_id": fixture["requester"], "agent": source["agent"]},
            "source_producer": {"session_id": source["session_id"], "agent": source["agent"]},
            "relationship_attribution": {"status": "unknown", "reason": "authored-association-unverified"},
            "review_binding": {"status": "unknown", "reason": "unsupported-host-boundary"}}
        if kind == "correction":
            expected["supersedes"] = fixture["review_relationships"]["finding"]["id"]
        if "verdict" in source["data"]:
            expected.update(declared_verdict=source["data"]["verdict"], verdict_scope="authored; not proof of whole-request coverage")
        expected_basis.setdefault(request["request_id"], {})[receipt["id"]] = expected
    for groups in review_pages.values():
        for expected in fixture["reviews"]:
            group = groups.get(expected["request_id"])
            if group is None:
                continue  # Exact applicable membership was checked above.
            require(all(group["request"].get(key) == expected[key] for key in ("mandate", "members", "rechecks"))
                    and group["request"].get("requester", {}).get("session_id") == fixture["requester"]
                    and group.get("frozen_work_membership") == [] and group.get("relationships_omitted") == 0
                    and group.get("qualification", {}).get("native_review_binding", {}).get("status") == "unknown",
                    "Connected review changed exact artifact scope, exclusions, recheck target or native qualification")
    for label, view in roots.items():
        included = {item["source"]["record_id"] for item in view["records"]}
        groups = review_pages[label]
        for request_id, basis in expected_basis.items():
            expected = {key: item for key, item in basis.items() if item["source_record_id"] in included}
            group = groups.get(request_id)
            require(not expected or group is not None, "Connected review omitted an applicable evidence owner")
            if group is None:
                continue
            actual = group.get("relationships")
            require(isinstance(actual, list) and all(isinstance(item, dict) and isinstance(item.get("id"), str) for item in actual)
                    and len(actual) == len(expected) and {item["id"] for item in actual} == set(expected),
                    "Connected review omitted, duplicated or substituted its registered evidence relationships")
            for item in actual:
                require(type(item.get("sequence")) is int and item["sequence"] > 0
                        and item.get("source_availability") == "record-available"
                        and {key: value for key, value in item.items() if key not in ("sequence", "source_availability")} == expected[item["id"]],
                        "Connected review changed its exact evidence basis, attribution or scope")
    for request in fixture["reviews"]:
        for member in request["members"]:
            prior_id = member.get("prior_review_request_id")
            if prior_id is None:
                continue
            matching = [edge for edge in connected["relationships"] if edge.get("kind") == "requested-prior-review"
                        and edge.get("from") == reviews[request["request_id"]]["ref"]
                        and edge.get("to") == reviews[prior_id]["ref"]]
            require(len(matching) == 1 and matching[0].get("meaning") == "authored"
                    and matching[0].get("source_record_id") is None
                    and matching[0].get("provenance") == {"owner": "review", "id": request["request_id"] + ":" + member["member_id"],
                        "author_session": fixture["requester"], "author_agent": fixture["records"]["finding"]["agent"]},
                    "Connected review lost its exact authored prior-review dependency")
    for request in fixture["reviews"][2:]:
        require(not request["rechecks"] and not reviews[request["request_id"]]["relationships"]
                and not any(edge.get("from") == reviews[request["request_id"]]["ref"]
                            and edge.get("kind") in ("requested-recheck", "requested-recheck-target") for edge in connected["relationships"]),
                "A pending prior-review request became an observed inspection or a requested recheck")
    require(any(edge.get("kind") == "requested-recheck-target"
                and edge.get("source_record_id") == fixture["records"]["correction"]["id"]
                and edge.get("provenance", {}).get("id") == fixture["correction_relationship"]
                for edge in connected["relationships"]), "Recheck did not retain the exact requested correction relationship")
    next_request = first_page.get("navigation", {}).get("next_records")
    require(next_request is not None and continuation.get("navigation", {}).get("repeat") == next_request
            and next_request.get("limit") == 5 and next_request.get("related") is True
            and next_request.get("record_id") == seed["source"]["record_id"]
            and all(next_request.get(key) == first_page["navigation"]["repeat"].get(key)
                    for key in ("action_id", "through", "owner_boundary", "owner_version"))
            and not any(key in next_request for key in ("match", "record_kinds", "branch_ref")),
            "Connected continuation lost its complete scope, seed or owner boundary")
    pages = [item["source"]["record_id"] for view in (first_page, continuation) for item in view["records"]]
    require(len(pages) == len(set(pages)) and set(pages) == set(originals)
            and continuation["navigation"].get("next_records") is None, "Connected continuation duplicated or omitted originals")
    rendering = assert_history_renderings(first_page, markdown, html)
    def parsed_blocks(document, dashboard):
        parsed = []
        for text in (re.findall(r"<pre><code>([\s\S]*?)</code></pre>", dashboard),
                     re.findall(r"(?:^|\n)((?:    [^\n]*\n)+)", document)):
            values = []
            for block in text:
                try:
                    values.append(json.loads(unescape(block) if block.startswith(("{", "[")) else
                                             "\n".join(line[4:] for line in block.splitlines())))
                except (json.JSONDecodeError, ValueError):
                    pass
            parsed.append(values)
        return parsed
    parsed = parsed_blocks(markdown, html)
    for query in (first_page["navigation"]["repeat"], next_request, first_page["navigation"]["next_connections"],
                  *(item["trajectory"] for item in first_page["records"]),
                  *(item["details"] for item in first_page["connections"]["reviews"])):
        require(all({"operation": "read", **query} in values for values in parsed),
                "Connected document/dashboard changed a copyable trajectory request")
    def relationship_objects(value):
        if isinstance(value, dict):
            return ([value] if value.get("format") == "loom-review-relationship/v1" else
                    [item for child in value.values() for item in relationship_objects(child)])
        return [item for child in value for item in relationship_objects(child)] if isinstance(value, list) else []
    rendered_basis = [relationship_objects(values) for values in parsed]
    for group in first_page["connections"]["reviews"]:
        for item in group["relationships"]:
            require(all(item in values for values in rendered_basis),
                    "Connected document/dashboard omitted or changed its registered review evidence basis")
    for group in first_page["connections"]["reviews"]:
        expected = group["request"]
        for value in (expected["request_id"], *expected["mandate"]["exclusions"]):
            require(value in markdown and value in html, "Connected document/dashboard lost review identity or exclusions")
    owner_page = owner_continuations["connected"][0]
    owner_markdown, owner_html = owner_continuations.get("markdown"), owner_continuations.get("html")
    require(isinstance(owner_markdown, str) and owner_markdown.startswith("# Engineering history\n")
            and isinstance(owner_html, str) and owner_html.startswith("<!doctype html>")
            and "default-src 'none'" in owner_html and "<script" not in owner_html,
            "Connected owner continuation did not render both inert shared formats")
    owner_parsed = parsed_blocks(owner_markdown, owner_html)
    owner_queries = [owner_page["navigation"]["repeat"], owner_page["connections"]["context"]["read"],
                     *(group["details"] for group in owner_page["connections"]["reviews"])]
    if owner_page["navigation"].get("next_connections"):
        owner_queries.append(owner_page["navigation"]["next_connections"])
    for query in owner_queries:
        require(all({"operation": "read", **query} in values for values in owner_parsed),
                "Connected owner document/dashboard changed a copyable continuation or context request")
    for text in (owner_markdown, owner_html):
        require("not a frozen retrospective selection" in text
                and "Significant recorded work" not in text and "Intended Plan" not in text
                and all(original["data"]["statement"] not in text for original in originals.values())
                and all(ref in text for ref in owner_page["connections"]["context"]["record_refs"]),
                "Connected owner rendering repeated original bodies or omitted its selected source context")
        for group in owner_page["connections"]["reviews"]:
            require(all(value in text for value in (group["request"]["request_id"], group["ref"], group["source"]["sha256"],
                                                    *group["request"]["mandate"]["exclusions"])),
                    "Connected owner rendering lost exact pending review identity, source or exclusions")
    return {"selected_records": len(originals), "review_requests": len(reviews), "review_relationships": sum(map(len, expected_basis.values())),
            "pending_prior_review_requests": len(fixture["reviews"]) - 2,
            "owner_continuation_pages": sum(len(owner_continuations[label]) for label in roots),
            "preknown_record_ids_supplied": False,
            "no_plan_or_workref_invented": True, "native_review_binding": "unknown", "complete_release_acceptance": "not established",
            "source_claims_unchanged": True, "ready_continuation_preserved": True, "rendering": rendering,
            "connection_rendering": {"ready_queries_preserved": len(owner_queries), "source_bodies_repeated": False},
            "qualification": "actual installed registered tools; controlled scripted provider; no unfamiliar-agent comprehension claim"}


def read_connection_pages(scenario, reader: str, origin: dict, label: str) -> list[dict]:
    """Follow one owner chain without replacing the caller's native cursor receipts."""
    connection_pages, current = [], origin
    while current.get("navigation", {}).get("next_connections") is not None:
        require(len(connection_pages) < 8, "Connected owner pagination did not terminate within its known population")
        current = scenario.read(reader, "history", {"operation": "read", **current["navigation"]["next_connections"]},
                                "connected-history-owner-" + label + "-" + str(len(connection_pages) + 1))
        connection_pages.append(current)
    return connection_pages


class HistoricalScenario(ReviewScenario):
    def __init__(self, host, root):
        super().__init__(host, root)
        self.invocation_plan = None
        self.retrievals = []

    def begin(self, session, code, hold=None):
        job = self.add(code=code, hold=hold)
        if self.invocation_plan is not None:
            self.invocation_plan.append({"session_id": session, "job": job,
                                         "code_sha256": hashlib.sha256(code.encode()).hexdigest()})
        start = event_count(self.root)
        self.submit(session, job)
        return job, start

    def read(self, actor, tool, query, label):
        start = event_count(self.root)
        began = time.monotonic()
        rendered = tool == "history" and query.get("response_format") in ("markdown", "html")
        if rendered:
            # Keep the actual native tool text. The inherited JSON-only invoke
            # helper is inappropriate for a document or dashboard response.
            self.command(actor, "return await tools.loom.history(" + encoded(query) + ")")
            value = None
        else:
            value = self.invoke(actor, tool, query)
        elapsed = time.monotonic() - began
        observed = events(self.root, after=start)
        before = [event for event in observed if event["type"] == "tool-before"
                  and event["data"].get("tool") in ("loom_" + tool, "loom." + tool)]
        after = [event for event in observed if event["type"] == "tool-after"
                 and event["data"].get("tool") in ("loom_" + tool, "loom." + tool)]
        require(len(before) == len(after) == 1 and call_key(before[0]["data"]) is not None
                and call_key(before[0]["data"]) == call_key(after[0]["data"])
                and after[0]["data"].get("status") == "completed",
                "Registered read receipt does not bind one exact native call")
        content = after[0]["data"]["result"]["content"]
        returned_text = content if isinstance(content, str) else "\n".join(
            part["text"] for part in content if part["type"] == "text")
        if rendered:
            value = returned_text
        size = len(returned_text.encode())
        require(size <= MAX_RESPONSE_BYTES, "Registered evidence response exceeds its public bound")
        require(after[0]["at"] >= before[0]["at"], "Native receipt clock reversed; latency unavailable")
        if tool == "trace":
            namespace = value.get("namespace", {})
            require(isinstance(namespace.get("project_id"), str) and "workspace_id" in namespace
                    and namespace.get("native_store_identity") == "unavailable",
                    "Native evidence omitted its namespace or invented a store identity")
        self.retrievals.append({"label": label, "tool": tool, "query": query, "result": value,
                                "response_text": returned_text,
                                "response_bytes": size, "tool_latency_ms": after[0]["at"] - before[0]["at"],
                                "driver_elapsed_ms": round(elapsed * 1000, 3)})
        return value

    def denied(self, actor, tool, query, reason=None):
        code = ("let rejected=false;try{await tools.loom." + tool + "(" + encoded(query)
                + ")}catch(error){rejected=true;}if(!rejected)throw new Error('Expected evidence denial');return 'denied';")
        receipts = self.command(actor, code)
        calls = [event for event in receipts if event["type"] == "tool-after"
                 and event["data"].get("tool") in ("loom_" + tool, "loom." + tool)]
        require(len(calls) == 1 and calls[0]["data"].get("status") == "error", "Missing registered evidence denial")
        if reason:
            require(reason in encoded(calls[0]["data"]), "Evidence denial had an unexpected reason")
        return calls[0]["data"]


def run(args) -> dict:
    repo, output = args.repository.resolve(), args.report_directory.resolve()
    output.mkdir(parents=True, exist_ok=False, mode=0o700)
    report = {"format": "loom-installed-historical-evidence/v1", "status": "UNPROVEN", "checks": [],
              "expected_host": HOST, "inspected_upstream_revision": UPSTREAM,
              "inspected_upstream_version": "2.3.0",
              "host_revision_provenance": "Historical 2.3.0 source inspection, not an inspection of the expected host; runtime identity is separately checked",
              "genuine_evaluator": "UNPROVEN", "protected_raw_release": "UNQUALIFIED-WITHHELD",
              "concurrent_revocation_fence": "UNQUALIFIED", "private_operator_originals": "NOT-ACCESSED",
              "storage_generation": {"status": "UNPROVEN", "reason": "physical oracle not completed"},
              "limitations": [
                  "Synthetic authored claims and native mechanics only; no private CI/Git originals were reproduced.",
                  "Export authenticity and completeness remain unverified in Loom, even for independently checked fixture bytes.",
                  "Native parentage, imported dispatch references and common Git revisions do not establish objective participation.",
                  "Revocation is exercised between retrievals; stale pending approval and atomic policy/return fencing remain unqualified.",
                  "Only this route's calls, UTF-8 response bytes and latency are measured; no baseline or token-cost saving is claimed.",
                  "Current activity explicitly enables experimental.part_rows=true; default OpenCode storage is not inferred.",
                  "Original GitHub responses use a disposable gh fixture through the real installed resolver; no live account authorization or private investigation is claimed.",
              ]}
    host = None
    temporary_root = None
    try:
        require(args.opencode is not None and args.opencode.is_file(), "Pinned installed OpenCode executable missing")
        report.update(verify_candidate(args, repo))
        report["input_sha256"] = {name: sha(repo / name) for name in (
            "tests/installed_historical_evidence.py", "tests/installed_native_review.py", "tests/native_review_oracle.py",
            "tests/installed_learning_stage4.py", "tests/installed_retrospective_populations.py", "tests/installed_original_sources.py", "tests/installed_questions.py", "tests/installed_host_smoke.py",
            "tests/installed_instruction_variants.py", "tests/question-host/server.ts", "tests/question-host/provider.mjs",
            "tests/question-host/review-script.ts", "package.json", "bun.lock", ".bun-version")}
        report["cli_sha256"] = sha(args.opencode.resolve())
        with tempfile.TemporaryDirectory(prefix="loom-installed-historical-") as temporary:
            root = Path(temporary).resolve()
            temporary_root = root
            project = root / "project"
            project.mkdir()
            env = isolated_environment(root)
            original_owner = install_source_owner(root, env)
            env["LOOM_QUESTION_FIXTURE"] = str(root)
            database = root / "data" / "fixture-native.db"
            env["OPENCODE_DB"] = str(database)
            if args.disable_filewatcher:
                env["OPENCODE_FILEWATCHER_DISABLE"] = "1"
                report["filewatcher"] = "disabled; watcher behavior UNPROVEN"
            report["host_version"] = subprocess.check_output(
                [str(args.opencode.resolve()), "--version"], env=env, text=True, timeout=15).strip()
            verify_host_version(report["host_version"])
            allow = [{"action": "*", "resource": "*", "effect": "allow"}]
            config = {"plugins": ["*", str(args.plugin.resolve()), str(repo / "tests/question-host")],
                      "agents": {name: {"description": "Synthetic historical evidence fixture",
                          "mode": mode, "system": "Execute only the local scripted fixture job.",
                          "model": "question-fixture/reader", "permissions": allow}
                          for name, mode in (("general", "primary"), ("reviewer", "subagent"))},
                      "model": "question-fixture/reader", "experimental": {"part_rows": True},
                      "update": "disable", "share": "disabled", "automations": False}
            (Path(env["OPENCODE_CONFIG_DIR"]) / "opencode.json").write_text(encoded(config))
            (project / ".loom.yaml").write_text("instructions: {enabled: false}\nledger: {capture: automatic}\n")
            (root / "jobs.json").write_text("{}")
            (project / "synthetic.txt").write_text("Synthetic unchanged fixture revision; no actual CI or GitHub evidence.\n")
            subprocess.run(["git", "init", "-q", str(project)], env=env, check=True, timeout=10)
            subprocess.run(["git", "-C", str(project), "add", "synthetic.txt"], env=env, check=True, timeout=10)
            subprocess.run(["git", "-C", str(project), "-c", "user.name=Historical Fixture", "-c",
                            "user.email=fixture@invalid", "commit", "-qm", "Synthetic fixture revision"],
                           env=env, check=True, timeout=10)
            report["synthetic_git_head"] = subprocess.check_output(
                ["git", "-C", str(project), "rev-parse", "HEAD"], env=env, text=True).strip()

            def check(name, **evidence):
                require(name in CHECKS and name not in {item["name"] for item in report["checks"]},
                        "Duplicate or unexpected historical evidence check")
                report["checks"].append({"name": name, "status": "PASS", **evidence})
                print("PASS " + name, flush=True)

            with audit_session(root) as audit:
                try:
                    host = PrivateHost(str(args.opencode.resolve()), project, env, output, "historical")
                    require(json.loads(host.get("/api/info", "info")).get("version") == HOST, "Wrong actual native host version")
                    host.wait_roster("/api/plugin", "plugins", lambda rows: all(any(
                        row.get("id") == name and row.get("state", {}).get("status") == "active" for row in rows)
                        for name in ("loom", "loom.question.fixture")))
                    scenario = HistoricalScenario(host, root)
                    parent, reader, second_reader = [scenario.create() for _ in range(3)]
                    owned = {parent, reader, second_reader}
                    action = scenario.invoke(parent, "action", {"operation": "create", "title": "Synthetic bounded restore trajectory",
                        "goal": "Preserve original failure, unchanged rerun, correction and distinct verification scopes."})
                    claims = [
                        ("result", None, "SYNTHETIC_ORIGINAL_FAILURE: /coarse refresh returned false; /windows passed. Indexed row and watcher order are unproven."),
                        ("qa", "pass", "SYNTHETIC_UNCHANGED_RERUN: both named subtests passed on unchanged code; the earlier failure remains evidence."),
                        ("result", None, "SYNTHETIC_CORRECTION: one test file distinguishes an old indexed row from a controlled replacing update."),
                        ("assessment", "pass", "SYNTHETIC_CORRECTED_VERIFICATION: both named subtests passed on corrected head; authored fixture claim, not external proof."),
                        ("qa", "pass", "SYNTHETIC_RACE_SCOPE: separate race job reports suite success only; watcher-first explanation remains plausible and unproven."),
                    ]
                    records, dispatches = [], []
                    for indices in ((0,), (1,), (2,), (3, 4)):
                        script = []
                        for index in indices:
                            kind, verdict, statement = claims[index]
                            query = {"operation": "add", "action_id": action["id"], "kind": kind, "statement": statement,
                                     "evidence_ids": [], "artifact_refs": [f"fixture://historical/artifact-{index}"]}
                            if verdict:
                                query["verdict"] = verdict
                            script.append("await tools.loom.record(" + encoded(query) + ")")
                        start = event_count(root)
                        receipt = scenario.dispatch(parent, scenario.add(code="return [" + ",".join(script) + "]"))
                        dispatches.append(receipt)
                        child = receipt["child_session_id"]
                        owned.add(child)
                        created = [result_value(event) for event in events(root, after=start) if event["type"] == "tool-after"
                                   and event["data"].get("sessionID") == child
                                   and event["data"].get("tool") in ("loom_record", "loom.record")
                                   and event["data"].get("status") == "completed"]
                        require(len(created) == len(indices), "Native child did not author the exact planned records")
                        for index, record in zip(indices, created):
                            require(record["session_id"] == child and record["data"]["statement"] == claims[index][2]
                                    and record["data"]["evidence_ids"] == [], "Authored source identity or evidence links changed")
                        records.extend(created)
                    children = [item["child_session_id"] for item in dispatches]
                    fillers = []
                    for _ in range(DIRECT_CHILDREN - len(children)):
                        session = request(host, "POST", "/api/session", {"parentID": parent, "agent": "reviewer",
                            "title": "Unrelated synthetic Session at the same Git revision", "model": {"providerID": "question-fixture", "id": "reader"},
                            "location": {"directory": str(project)}})["id"]
                        owned.add(session)
                        fillers.append(session)
                    grandchildren = [request(host, "POST", "/api/session", {"parentID": fillers[0], "agent": "reviewer",
                        "title": "Synthetic grandchild", "location": {"directory": str(project)}})["id"] for _ in range(3)]
                    owned.update(grandchildren)
                    # A separate Action preserves the original five-record/source
                    # controls while exercising new selectors in the installed host.
                    # All sources are authored through registered tools, before the
                    # read-only phase and the native-source immutability snapshot.
                    discovery_action = scenario.invoke(parent, "action", {"operation": "create",
                        "title": "Synthetic competing findings", "goal": "Investigate the early FROST_47 failure"})
                    hidden_original = scenario.invoke(parent, "record", {"operation": "add", "action_id": discovery_action["id"],
                        "kind": "concern", "statement": "FROST_47 early timeout; attribution remains unproven."})
                    scenario.invoke(parent, "record", {"operation": "add", "action_id": discovery_action["id"],
                        "kind": "result", "statement": "FROST_47 rerun passed unchanged code; correction verification remains incomplete."})
                    for index, session in enumerate(fillers[:24]):
                        competing = [{"operation": "add", "action_id": discovery_action["id"], **record} for record in (
                            {"kind": "concern", "statement": f"Unrelated queue {index} reports a newer concern."},
                            {"kind": "assessment", "verdict": "fail", "statement": f"Unrelated queue {index} failed its scoped check."},
                            {"kind": "result", "statement": f"Unrelated queue {index} reports a later result."},
                        )]
                        receipts = scenario.command(session, "return [" + ",".join(
                            "await tools.loom.record(" + encoded(query) + ")" for query in competing) + "]")
                        authored = [event for event in receipts if event["type"] == "tool-after"
                                    and event["data"].get("tool") in ("loom_record", "loom.record")]
                        require(len(authored) == 3 and all(event["data"].get("status") == "completed" for event in authored),
                                "Installed discovery fixture did not author its competing findings")
                    connected_fixture = prepare_connected_history(scenario, reader)
                    # Keep this separate from the connected navigation fixture:
                    # its later associations must not alter the earlier oracles.
                    population_start = event_count(root)
                    scenario.invocation_plan = []
                    population = prepare_population(scenario, reader, prepare_connected_history(scenario, reader))
                    setup_effects = assert_population_setup_effects(events(root, after=population_start), reader, scenario.invocation_plan)
                    report["population_setup_driver_invocations"] = scenario.invocation_plan
                    scenario.invocation_plan = None
                    check("frozen-population-preview-freeze-and-preparation",
                          population_id=population["frozen"]["population_id"], manifest_sha256=population["frozen"]["manifest_sha256"],
                          preview_pages=population["expected"]["pages"], member_count=population["expected"]["member_count"],
                          preparation_request_id=population["prepared"]["request_id"], freeze_replay_identity_preserved=True,
                          source_policy="declared-not-authority", **setup_effects)
                    original_start = event_count(root)
                    scenario.invocation_plan = []
                    original_population = prepare_original_population(scenario, second_reader,
                        lambda: native_export(host, owned, second_reader), original_owner)
                    report["original_source_setup_effects"] = assert_population_setup_effects(
                        events(root, after=original_start), second_reader, scenario.invocation_plan)
                    report["original_source_setup_driver_invocations"] = scenario.invocation_plan
                    scenario.invocation_plan = None
                    idle(host, [parent, reader, *children])
                    originals = {session: native_export(host, owned, session) for session in (parent, *children)}
                    inline = import_inline_control(host, owned, project, originals[parent])
                    imported = inline["info"]["id"]
                    originals[imported] = inline
                    export_files = {}
                    for label, exported in (("split", originals[parent]), ("inline", inline)):
                        path = project / (label + "-evidence.json")
                        path.write_text(encoded(exported) + "\n")
                        path.chmod(0o600)
                        export_files[label] = path
                    report["fixture"] = {"parent": parent, "reader": reader, "second_reader": second_reader,
                        "participating_children": children, "direct_children": DIRECT_CHILDREN, "grandchildren": grandchildren,
                        "same_revision_nonparticipant": fillers[0], "action": action["id"], "record_ids": [item["id"] for item in records],
                        "dispatches": dispatches, "imported_control": imported,
                        "discovery_action": discovery_action["id"], "discovery_competing_sessions": 24,
                        "discovery_target_record_id": hidden_original["id"],
                        "connected_action": connected_fixture["action"]["id"], "connected_author": reader,
                        "connected_original_record_ids": [item["id"] for item in connected_fixture["records"].values()],
                        "authored_support": "original five-record Action: empty evidence_ids; no objective registration or Loom assignment/delivery",
                        "connected_support": "separate no-Plan Action; attributed objective links and requester-owned artifact review scopes; no native review execution"}
                    read_start = event_count(root)
                    scenario.invocation_plan = []

                    sessions, pages, cursor = [], [], None
                    for _ in range(10):
                        query = {"operation": "children", "access": "historical", "session_id": parent, "limit": 50}
                        if cursor:
                            query["cursor"] = cursor
                        page = scenario.read(reader, "trace", query, "historical-children")
                        require(page["coverage"] == {"direct_children": True, "recursive": False, "snapshot": False}
                                and "scanned" not in page, "Historical page widened its structural or snapshot claim")
                        sessions.extend(item["id"] for item in page["sessions"])
                        pages.append(page)
                        cursor = page["next_cursor"]
                        if cursor is None:
                            break
                    require(cursor is None and len(sessions) == len(set(sessions)) == DIRECT_CHILDREN
                            and set(sessions) == set(children + fillers), "Bounded traversal omitted or duplicated direct children")
                    require(all(item["objective_participation"] == "not-established"
                                for page in pages for item in page["sessions"]), "Parentage became objective membership")
                    descendants = scenario.read(reader, "trace", {"operation": "children", "access": "historical",
                        "session_id": fillers[0], "limit": 50}, "explicit-selected-descendants")
                    require({item["id"] for item in descendants["sessions"]} == set(grandchildren), "Explicit descendant inventory changed")
                    check("historical-complete-direct-child-traversal", children=len(sessions), pages=len(pages), grandchildren=3)

                    projected = []
                    for child in children:
                        after = 0
                        for _ in range(3):
                            page = scenario.read(reader, "record", {"operation": "query", "projection": "metadata",
                                "action_id": action["id"], "source_session_id": child, "record_kinds": ["result", "qa", "assessment"],
                                "after": after, "limit": 1}, "record-source-metadata")
                            require(isinstance(page.get("source_store_id"), str), "Record projection omitted its namespace identity")
                            require(all(item["session_id"] == child and "data" not in item and item["evidence_count"] == 0
                                        for item in page["items"]), "Metadata query leaked bodies, widened Session scope or invented support")
                            projected.extend(page["items"])
                            if page["next_after"] is None:
                                break
                            require(page["next_after"] > after, "Record sequence continuation failed to advance")
                            after = page["next_after"]
                        else:
                            raise RuntimeError("Bounded record traversal failed to terminate")
                    require({item["id"] for item in projected} == {item["id"] for item in records}
                            and len(projected) == 5, "Four selected Sessions did not resolve the exact five authored records")
                    through = max(item["sequence"] for item in projected)
                    for original in records:
                        page = scenario.read(reader, "record", {"operation": "query", "projection": "fields", "fields": ["statement", "evidence_ids"],
                            "record_id": original["id"], "source_session_id": original["session_id"], "action_id": action["id"],
                            "through": through}, "exact-record-fields")
                        require(len(page["items"]) == 1 and page["items"][0]["data"] == {
                            key: original["data"][key] for key in ("statement", "evidence_ids")}, "Exact field projection changed or widened the original")
                    empty = scenario.read(reader, "record", {"operation": "query", "projection": "metadata", "action_id": action["id"],
                        "source_session_id": fillers[0], "record_kinds": ["result", "qa", "assessment"]}, "unrelated-same-revision-control")
                    require(empty["items"] == [], "Same-revision nonparticipant inherited Action source records")
                    check("exact-five-records-four-source-sessions", records=5, source_sessions=4, through=through)

                    history_query = {"operation": "read", "action_id": action["id"]}
                    history = scenario.read(reader, "history", history_query, "layered-history-overview")
                    # Select from returned meaning, not a supplied child or record ID.
                    failure = [item for item in history["highlights"]
                               if (item.get("excerpt") or "").startswith("SYNTHETIC_ORIGINAL_FAILURE:")]
                    require(len(failure) == 1, "History overview did not reveal one original-failure branch")
                    expanded = scenario.read(reader, "history", {"operation": "read", **failure[0]["expand"]},
                                             "layered-history-selected-branch")
                    history_original = scenario.read(reader, failure[0]["source"]["tool"].removeprefix("loom_"),
                                                     failure[0]["source"]["query"], "layered-history-exact-original")
                    navigation = assert_history_navigation(history, expanded, history_original, records[0])
                    require(history["totals"]["reported_passes"] == 3
                            and not any(session in encoded(history) for session in fillers + grandchildren),
                            "History changed authored verdict counts or inferred unrecorded native membership")
                    check("layered-history-top-down-selective-original", **navigation)

                    bounded_history_query = {**history_query, "through": history["boundary"]["observed_through"]}
                    history_markdown = scenario.read(reader, "history", {**bounded_history_query, "response_format": "markdown"},
                                                     "layered-history-document")
                    history_html = scenario.read(reader, "history", {**bounded_history_query, "response_format": "html"},
                                                 "layered-history-dashboard")
                    check("layered-history-shared-document-and-dashboard",
                          **assert_history_renderings(history, history_markdown, history_html))

                    discovery_overview = scenario.read(reader, "history", {"operation": "read", "action_id": discovery_action["id"]},
                                                       "layered-discovery-initial-overview")
                    discovery_query = {"operation": "read", "action_id": discovery_action["id"], "match": "FROST_47",
                                       "record_kinds": ["concern"], "through": discovery_overview["boundary"]["observed_through"]}
                    discovered = scenario.read(reader, "history", discovery_query, "layered-discovery-question-terms")
                    matches = [item for item in discovered["records"] if "FROST_47" in (item.get("excerpt") or "")]
                    require(len(matches) == 1, "Installed selective discovery did not identify the requested finding")
                    discovered_branch = scenario.read(reader, "history", {"operation": "read", **matches[0]["expand"]},
                                                      "layered-discovery-nested-branch")
                    discovered_original = scenario.read(reader, "record", matches[0]["source"]["query"], "layered-discovery-original")
                    discovery_receipt = assert_history_discovery(discovery_overview, discovered, discovered_branch,
                                                                discovered_original, hidden_original)
                    discovery_markdown = scenario.read(reader, "history", {**discovery_query, "response_format": "markdown"},
                                                       "layered-discovery-document")
                    discovery_html = scenario.read(reader, "history", {**discovery_query, "response_format": "html"},
                                                   "layered-discovery-dashboard")
                    check("layered-history-discovery-outside-overview", **discovery_receipt,
                          competing_sessions=24, rendering=assert_history_renderings(discovered, discovery_markdown, discovery_html))

                    connected_discovery = scenario.read(reader, "history", {"operation": "read",
                        "action_id": connected_fixture["action"]["id"], "match": "CEDAR_187", "record_kinds": ["concern"]},
                        "connected-history-question-terms")
                    require(len(connected_discovery.get("records", [])) == 1, "Connected fixture did not discover one initial finding")
                    connected_query = {"operation": "read", **connected_discovery["records"][0]["trajectory"]}
                    connected = scenario.read(reader, "history", connected_query, "connected-history-related-trajectory")
                    connected_page = scenario.read(reader, "history", {**connected_query, "limit": 5}, "connected-history-first-page")
                    require(connected_page.get("navigation", {}).get("next_records"), "Connected fixture did not expose continuation")
                    connected_next = scenario.read(reader, "history", {"operation": "read", **connected_page["navigation"]["next_records"]},
                                                   "connected-history-ready-continuation")
                    owner_continuations = {}
                    for label, origin in (("connected", connected), ("first_page", connected_page), ("continuation", connected_next)):
                        owner_continuations[label] = read_connection_pages(scenario, reader, origin, label)
                    require(owner_continuations["connected"], "Connected review fan-out did not return a continuation")
                    owner_render_query = {"operation": "read", **owner_continuations["connected"][0]["navigation"]["repeat"]}
                    owner_continuations["markdown"] = scenario.read(reader, "history", {**owner_render_query, "response_format": "markdown"},
                                                                   "connected-history-owner-document")
                    owner_continuations["html"] = scenario.read(reader, "history", {**owner_render_query, "response_format": "html"},
                                                               "connected-history-owner-dashboard")
                    connected_render_query = {"operation": "read", **connected_page["navigation"]["repeat"]}
                    connected_markdown = scenario.read(reader, "history", {**connected_render_query, "response_format": "markdown"},
                                                       "connected-history-document")
                    connected_html = scenario.read(reader, "history", {**connected_render_query, "response_format": "html"},
                                                   "connected-history-dashboard")
                    check("connected-history-owner-relations-and-frozen-review-scope",
                          **assert_connected_history(connected_discovery, connected, connected_page, connected_next,
                                                     connected_markdown, connected_html, connected_fixture, owner_continuations))

                    population_first = scenario.read(reader, "history", population["query"], "population-frozen-first")
                    population_pages = read_population_pages(scenario, reader, population_first, "population-frozen")
                    population_read = assert_population_pages(population_pages, population["fixture"], state="frozen",
                        population_id=population["frozen"]["population_id"])
                    assert_population_stable(population["expected"], population_read, population["frozen"]["population_id"])
                    for item in population_read["items"]:
                        if item["source"]["kind"] != "ledger-record":
                            continue
                        original = next(record for record in population["fixture"]["records"].values() if record["id"] == item["source"]["id"])
                        selected_original = scenario.read(reader, "history", {"operation": "population-source",
                            "population_id": population["frozen"]["population_id"], "manifest_sha256": population["frozen"]["manifest_sha256"],
                            "member_key": item["key"]}, "population-permitted-original")
                        assert_population_original(selected_original, item, original, population["frozen"]["population_id"],
                                                   population["frozen"]["manifest_sha256"])
                    population_markdown = scenario.read(reader, "history", {**population["query"], "response_format": "markdown"},
                                                        "population-frozen-document")
                    population_html = scenario.read(reader, "history", {**population["query"], "response_format": "html"},
                                                    "population-frozen-dashboard")
                    check("frozen-population-complete-membership-and-shared-inspection", pages=population_read["pages"],
                          member_count=population_read["member_count"], exact_originals=population_read["original_count"],
                          rendering=assert_population_renderings(population_first, population_markdown, population_html))
                    check("frozen-original-source-native-and-external-read",
                          **inspect_original_population(scenario, original_population))
                    check("frozen-original-source-bounded-readback",
                          **inspect_original_fragments(scenario, original_population))

                    inventories = {}
                    for label, session in (("split", parent), ("inline", imported)):
                        items, cursor = [], None
                        for _ in range(5):
                            query = {"operation": "parts", "session_id": session, "export_path": export_files[label].name,
                                     "tool": "subagent", "limit": 2}
                            if cursor:
                                query["cursor"] = cursor
                            page = scenario.read(reader, "trace", query, label + "-native-parts")
                            require(page["coverage"]["authenticity"] == "provided-export-unverified"
                                    and page["coverage"]["full_history"] is None and page["coverage"]["location_verified"] is True,
                                    "Provided export was presented as authenticated or complete history")
                            require(page["source_sha256"] == sha(export_files[label]), "Native source hash did not pin exact supplied bytes")
                            require(not any(claim[2] in encoded(page) for claim in claims), "Native metadata exposed authored body content")
                            items.extend(page["items"])
                            inventories.setdefault(label, page)
                            cursor = page["next_cursor"]
                            if cursor is None:
                                break
                        require(cursor is None and len(items) == 4, "Native dispatch inventory omitted or duplicated exact parts")
                        found = []
                        native = tool_parts(originals[session])
                        for item in items:
                            source = scenario.read(reader, "trace", {"operation": "source", "session_id": session,
                                "export_path": export_files[label].name, "message_id": item["message_id"], "part_id": item["part_id"],
                                "fields": ["status", "dispatch"], "source_sha256": page["source_sha256"], "part_sha256": item["part_sha256"]},
                                label + "-exact-native-dispatch")
                            original = native[(item["message_id"], item["part_id"])]
                            require(source["status"] == "resolved" and source["fields"] == {
                                "status": original["state"]["status"], "dispatch": {"session_id": original["state"]["metadata"]["sessionID"],
                                "source_field": "state.metadata.sessionID"}}, "Exact native dispatch projection disagrees with the source owner")
                            found.append(source["fields"]["dispatch"]["session_id"])
                        require(set(found) == set(children), "Exact native dispatch references changed child identity")
                    structural = scenario.read(reader, "trace", {"operation": "parts", "session_id": parent,
                        "export_path": export_files["split"].name, "match": children[0]}, "structural-dispatch-match")
                    require(len(structural["items"]) == 1 and set(structural["matching"]["fields"]) == {"tool", "status", "dispatch"},
                            "Default matching did not select only projected structural fields")
                    body_control = scenario.read(reader, "trace", {"operation": "parts", "session_id": parent,
                        "export_path": export_files["split"].name, "match": "LOOM_HARNESS_JOB:"}, "structural-body-sentinel-control")
                    require(body_control["items"] == [], "Default structural matching inspected native input bodies")
                    check("native-dispatch-projection-and-source-pins", split_parts=4, inline_parts=4,
                          imported_dispatch="stored transcript references only; no imported-Session dispatch attestation")

                    marker = "SYNTHETIC_OWN_ORIGINAL_" + secrets.token_hex(12)
                    scenario.command(reader, "return " + json.dumps(marker))
                    own = scenario.read(reader, "trace", {"operation": "parts", "tool": "execute", "match": marker,
                        "match_fields": ["output"], "limit": 50}, "own-context-explicit-body-match")
                    require(len(own["items"]) == 1, "Own-context matching did not find one exact original output")
                    item = own["items"][0]
                    exact = {"operation": "source", "message_id": item["message_id"], "part_id": item["part_id"],
                             "fields": ["output"], "part_sha256": item["part_sha256"]}
                    original = scenario.read(reader, "trace", exact, "own-context-part-pin-after-append")
                    current = tool_parts(native_export(host, owned, reader))[(item["message_id"], item["part_id"])]
                    require(original["status"] == "resolved" and original["fields"]["output"] == current["state"]["content"]
                            and marker in encoded(original["fields"]["output"])
                            and original["source_sha256"] != own["source_sha256"], "Exact part pin failed after legitimate context append")
                    changed = scenario.read(reader, "trace", {**exact, "part_sha256": "0" * 64}, "own-context-wrong-part-pin")
                    require(changed["status"] == "changed" and changed["fields"] == {}, "Wrong part pin substituted an original")
                    missing = scenario.read(reader, "trace", {**exact, "part_id": "missing_fixture_part"}, "own-context-missing-exact-source")
                    require(missing["status"] == "missing" and missing["fields"] == {}, "Missing exact tuple substituted another part")
                    check("own-context-exact-original-and-part-pin", source_messages_changed=True, exact_original_equal=True)

                    target = inventories["split"]["items"][0]
                    cross = {"operation": "source", "session_id": parent, "message_id": target["message_id"], "part_id": target["part_id"], "fields": ["output"]}
                    scenario.denied(reader, "trace", cross, "unsupported-source-release")
                    scenario.denied(reader, "trace", {**cross, "export_path": export_files["split"].name}, "unsupported-source-release")
                    scenario.denied(reader, "trace", {"operation": "parts", "session_id": parent, "export_path": export_files["split"].name,
                        "match": "LOOM_HARNESS_JOB:", "match_fields": ["input"]}, "unsupported-source-release")
                    check("cross-session-and-export-raw-release-blocked", raw_reads=2, body_matching=1)

                    def set_policy(rules, target=reader):
                        request(host, "PATCH", f"/api/session/{target}", {"permissions": rules})
                        require(request(host, "GET", f"/api/session/{target}").get("permissions") == rules,
                                "Native reader policy did not retain the exact rules")

                    def selective_policy(query, selected_fields):
                        encode_id = lambda value: quote(value, safe="-_.!~*'()")
                        source_session = query.get("session_id", reader)
                        parent_scope = "session:" + encode_id(source_session)
                        scope = (parent_scope + ":message:" + encode_id(query["message_id"])
                                 + ":part:" + encode_id(query["part_id"]))
                        resources = ["loom:evidence:discover:" + parent_scope, "loom:evidence:discover:" + scope]
                        for field in selected_fields:
                            resources += [f"loom:evidence:inspect:{scope}:view:native-{field}",
                                          f"loom:evidence:disclose:{scope}:view:native-{field}:recipient:{encode_id(reader)}"]
                        rules = allow + [{"action": "read", "resource": "loom:evidence:*", "effect": "deny"}]
                        rules += [{"action": "read", "resource": resource, "effect": "allow"} for resource in resources]
                        set_policy(rules)
                        return rules

                    selected = {"operation": "source", "session_id": parent,
                        "export_path": export_files["split"].name, "message_id": target["message_id"],
                        "part_id": target["part_id"], "part_sha256": target["part_sha256"], "fields": ["dispatch"]}
                    selected_original = tool_parts(originals[parent])[(target["message_id"], target["part_id"])]
                    selected_dispatch = {"dispatch": {"session_id": selected_original["state"]["metadata"]["sessionID"],
                                                      "source_field": "state.metadata.sessionID"}}
                    dispatch_rules = selective_policy(selected, ["dispatch"])
                    scenario.read(reader, "trace", selected, "selective-dispatch-status-inventory-denied")
                    selective_checks = [assert_exact_field_envelope(scenario.retrievals[-1]["response_text"],
                        selected_dispatch, selected_original["state"]["status"])]
                    scenario.denied(reader, "trace", {**selected, "fields": ["dispatch", "status"]})
                    scenario.denied(reader, "trace", {"operation": "parts", "session_id": parent,
                        "export_path": export_files["split"].name, "tool": "subagent"})
                    combined_rules = selective_policy(selected, ["dispatch", "status"])
                    scenario.read(reader, "trace", {**selected, "fields": ["dispatch", "status"]}, "selective-status-explicitly-granted")
                    selective_checks.append(assert_exact_field_envelope(scenario.retrievals[-1]["response_text"],
                        {**selected_dispatch, "status": selected_original["state"]["status"]}, selected_original["state"]["status"]))
                    output_rules = selective_policy(exact, ["output"])
                    scenario.read(reader, "trace", exact, "selective-own-output-status-inventory-denied")
                    selective_checks.append(assert_exact_field_envelope(scenario.retrievals[-1]["response_text"],
                        {"output": current["state"]["content"]}, current["state"]["status"]))
                    set_policy(allow)
                    report["selective_field_policy"] = {"dispatch_only": dispatch_rules, "dispatch_and_status": combined_rules,
                                                       "own_output_only": output_rules}
                    check("selective-native-field-disclosure", successful_projections=selective_checks,
                          denied_status_request=True, denied_inventory_request=True,
                          policy="native evidence denied by default; exact selected fields explicitly allowed")

                    def policy(resource):
                        set_policy(allow + [{"action": "read", "resource": resource, "effect": "deny"}])

                    population_denials = 0
                    for response_format in ("json", "markdown", "html"):
                        resource = f"loom:evidence:inspect:session:{reader}:view:retrospective-population"
                        policy(resource)
                        denial = scenario.denied(reader, "history", {**population["query"], "response_format": response_format})
                        assert_evidence_permission_denial(denial, resource,
                            [record["data"]["statement"] for record in population["fixture"]["records"].values()]
                            + [record["id"] for record in population["fixture"]["records"].values()])
                        population_denials += 1
                        set_policy(allow)
                    scenario.denied(reader, "history", {**population["query"], "manifest_sha256": "f" * 64})
                    check("frozen-population-native-source-denials", derived_denials=population_denials,
                          wrong_manifest_identity_rejected=True, protected_originals_disclosed=False)
                    check("frozen-original-source-identity-and-denial-controls",
                          **exercise_original_negatives(scenario, original_population, reader,
                              lambda rules: set_policy(rules, second_reader), allow))

                    children_query = {"operation": "children", "access": "historical", "session_id": parent, "limit": 50}
                    parts_query = {"operation": "parts", "session_id": parent, "export_path": export_files["split"].name, "tool": "subagent"}
                    for resource, query in (
                        (f"loom:evidence:discover:session:{parent}", children_query),
                        (f"loom:evidence:disclose:session:{parent}:view:native-parts:recipient:{reader}", parts_query),
                        (f"loom:evidence:inspect:session:{parent}:view:native-dispatch", {**parts_query, "match": children[0]}),
                        (str(export_files["split"]), parts_query),
                    ):
                        policy(resource)
                        denial = scenario.denied(reader, "trace", query)
                        require(not any(child in encoded(denial.get("result", {})) for child in children),
                                "Revoked read disclosed protected child identities")
                        request(host, "PATCH", f"/api/session/{reader}", {"permissions": allow})
                    restored = scenario.read(reader, "trace", parts_query, "policy-restored-structural-read")
                    require(len(restored["items"]) == 4, "Policy restoration did not restore authorized structural reading")
                    check("revoked-discovery-inspection-disclosure-and-file-read-denied", revocations=4, timing="between completed retrievals")

                    history_denials = 0
                    for resource, response_format in (
                        (f"loom:evidence:discover:action:{action['id']}", "json"),
                        (f"loom:evidence:inspect:session:{records[0]['session_id']}:view:engineering-history", "markdown"),
                        (f"loom:evidence:disclose:session:{records[0]['session_id']}:view:engineering-history:recipient:{reader}", "html"),
                    ):
                        policy(resource)
                        denial = scenario.denied(reader, "history", {**bounded_history_query, "response_format": response_format})
                        assert_evidence_permission_denial(denial, resource,
                            [claim[2] for claim in claims] + [record["id"] for record in records])
                        history_denials += 1
                        set_policy(allow)
                    filtered_history_denials = 0
                    for response_format in ("json", "markdown", "html"):
                        resource = f"loom:evidence:inspect:session:{fillers[23]}:view:engineering-history"
                        policy(resource)
                        denial = scenario.denied(reader, "history", {**discovery_query, "response_format": response_format})
                        assert_evidence_permission_denial(denial, resource, ["FROST_47", hidden_original["id"]])
                        filtered_history_denials += 1
                        set_policy(allow)
                    # The shared view grants no original-record authority. Follow the
                    # exact request emitted above under an explicit original denial.
                    policy(f"loom:evidence:inspect:session:{records[0]['session_id']}:record:{records[0]['id']}:view:record-full")
                    scenario.denied(reader, "record", failure[0]["source"]["query"])
                    set_policy(allow)
                    scenario.denied(reader, "history", {"operation": "read", "session_id": records[0]["session_id"],
                                                       "branch_ref": failure[0]["branch_ref"]}, "scope")
                    session_history = scenario.read(reader, "history", {"operation": "read", "session_id": records[0]["session_id"]},
                                                    "layered-history-session-scope")
                    require(session_history["scope"] == {"session_id": records[0]["session_id"]}
                            and session_history["intent"]["goal"] is None and session_history["intended_plan"] is None
                            and action["title"] not in encoded(session_history),
                            "Session history read linked Action intent without Action authority")
                    check("layered-history-derived-source-and-scope-denials", derived_denials=history_denials,
                          filtered_nonmatching_contributor_denials=filtered_history_denials,
                          original_denials=1, mismatched_branch_scope=1, session_scope_withholds_action_content=True,
                          timing="native policy changed between completed reads; in-flight final-assertion denial covered by registered-tool tests")

                    scenario.denied(second_reader, "trace", {**children_query, "cursor": pages[0]["next_cursor"]}, "cursor")
                    scenario.denied(reader, "trace", {**children_query, "session_id": imported, "cursor": pages[0]["next_cursor"]}, "cursor")
                    saved = export_files["split"].read_bytes()
                    export_files["split"].write_bytes(saved + b"\n")
                    scenario.denied(reader, "trace", {**parts_query, "limit": 2, "cursor": inventories["split"]["next_cursor"]}, "cursor")
                    changed = scenario.read(reader, "trace", {"operation": "source", "session_id": parent,
                        "export_path": export_files["split"].name, "message_id": target["message_id"], "part_id": target["part_id"],
                        "fields": ["status"], "source_sha256": inventories["split"]["source_sha256"]}, "changed-export-exact-source")
                    require(changed["status"] == "changed" and changed["fields"] == {}, "Changed export substituted an original")
                    export_files["split"].write_bytes(saved + b"\xff")
                    scenario.denied(reader, "trace", parts_query, "UTF-8")
                    export_files["split"].write_bytes(saved)
                    check("source-change-and-cursor-scope-denied", recipient_and_parent_bound=True,
                          changed_export_withheld=True, invalid_utf8_rejected=True, hash_pins="original file bytes")

                    host.close()
                    host = PrivateHost(str(args.opencode.resolve()), project, env, output, "population-restart")
                    host.wait_roster("/api/plugin", "plugins", lambda rows: all(any(
                        row.get("id") == name and row.get("state", {}).get("status") == "active" for row in rows)
                        for name in ("loom", "loom.question.fixture")))
                    scenario.host = host
                    restarted_first = scenario.read(reader, "history", population["query"], "population-restarted-first")
                    restarted_pages = read_population_pages(scenario, reader, restarted_first, "population-restarted")
                    restarted = assert_population_pages(restarted_pages, population["fixture"], state="frozen",
                        population_id=population["frozen"]["population_id"])
                    assert_population_stable(population_read, restarted, population["frozen"]["population_id"])
                    check("frozen-population-restart-and-late-associations", population_id=population["frozen"]["population_id"],
                          manifest_sha256=restarted["manifest_sha256"], late_record_excluded=population["late"]["id"],
                          late_existing_source_association_excluded=population["fixture"]["unrelated"]["id"],
                          same_membership_after_restart=True, member_count=restarted["member_count"])
                    check("frozen-original-source-restart", **inspect_original_restart(scenario, original_population))

                    for session, before in originals.items():
                        require(native_export(host, owned, session) == before, "Historical native Session changed during evidence retrieval")
                    read_receipts = events(root, after=read_start)
                    effects = assert_read_only_effects(read_receipts, {reader, second_reader}, scenario.invocation_plan)
                    require(not any(event["type"] == "model-request" and event["data"].get("agent") == "evaluator"
                                    for event in events(root)), "Fixture unexpectedly invoked an Evaluator")
                    check("historical-sources-unchanged-and-no-evaluator-effects", historical_sources=len(originals), **effects)
                    report["expected_driver_invocations"] = scenario.invocation_plan
                    report["retrieval_metrics"] = {"successful_registered_reads": len(scenario.retrievals),
                        "returned_tool_text_bytes": sum(item["response_bytes"] for item in scenario.retrievals),
                        "registered_tool_latency_ms": sum(item["tool_latency_ms"] for item in scenario.retrievals),
                        "driver_elapsed_ms": round(sum(item["driver_elapsed_ms"] for item in scenario.retrievals), 3),
                        "maximum_response_bytes": max(item["response_bytes"] for item in scenario.retrievals),
                        "negative_control_calls": sum(event["type"] == "tool-after" and event["data"].get("status") == "error"
                            and event["data"].get("tool") in ("loom_trace", "loom.trace", "loom_record", "loom.record", "loom_history", "loom.history") for event in read_receipts),
                        "cost_claim": "No reliable token-cost estimate or baseline reduction is asserted."}
                    (output / "retrievals.json").write_text(json.dumps(scenario.retrievals, indent=2) + "\n")
                    (output / "retrievals.json").chmod(0o600)
                    for label, exported in (("split", originals[parent]), ("inline", inline)):
                        (output / (label + "-source.json")).write_text(encoded(exported) + "\n")
                        (output / (label + "-source.json")).chmod(0o600)
                    host.close()
                    host = None
                    try:
                        generation = physical_generation_oracle(database, originals[parent], inline)
                    except Exception as error:
                        report["storage_generation"] = {"status": "UNPROVEN", "reason": f"{type(error).__name__}: {error}"}
                        raise
                    report["storage_generation"] = generation
                    check("native-inline-and-split-export-normalization", **{key: value for key, value in generation.items() if key != "status"})
                    require({item["name"] for item in report["checks"]} == CHECKS, "Historical qualification omitted required checks")
                    report["status"] = "PASS"
                finally:
                    if host:
                        host.close()
                        host = None
                    try:
                        snapshot = audit.finalize(output / "audit.ndjson")
                        report["audit"] = {"sha256": snapshot.sha256, "bytes": snapshot.byte_count, "events": len(snapshot.events)}
                    except Exception as error:
                        report["status"] = "FAIL"
                        report["audit_error"] = f"{type(error).__name__}: {error}"
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = f"{type(error).__name__}: {error}"
    finally:
        report["cleanup"] = {"private_host_stopped": host is None or host.proc.poll() is not None,
                             "disposable_root_removed": temporary_root is None or not temporary_root.exists()}
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        (output / "report.json").chmod(0o600)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--opencode", type=Path, default=Path(shutil.which("opencode")) if shutil.which("opencode") else None)
    parser.add_argument("--repository", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--plugin", type=Path, required=True)
    parser.add_argument("--artifact", type=Path, required=True)
    parser.add_argument("--expect-plugin-version", default="2.0.0-alpha.1")
    parser.add_argument("--expect-head", required=True)
    parser.add_argument("--report-directory", type=Path, required=True)
    parser.add_argument("--disable-filewatcher", action="store_true")
    report = run(parser.parse_args())
    print(json.dumps({key: report.get(key) for key in ("status", "source_head", "error", "checks", "limitations")}))
    raise SystemExit({"PASS": 0, "FAIL": 1, "UNPROVEN": 2}[report["status"]])


if __name__ == "__main__":
    main()
