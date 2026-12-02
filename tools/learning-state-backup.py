#!/usr/bin/env python3
"""Offline, manifest-bound backup/restore for Loom Action and learning SQLite state.

Never opens source or preserved backup databases with SQLite. All SQLite checks
run on disposable copies. Does not stop writers, repair files, migrate schemas,
touch native sessions, or authorize work.
"""
import argparse
from bisect import bisect_right
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import sys
import tempfile
from uuid import uuid4

# Match the Store classifier: inspect all enclosing data members, not a
# JSON path with duplicate-member semantics. No raw output is permitted.
REQUIRED_SEMANTIC = """CASE WHEN json_valid(data) THEN
    (SELECT count(*) FROM json_each(data) AS enclosing WHERE enclosing.key='data')>1
    OR EXISTS (
        SELECT 1 FROM json_each(data) AS enclosing
        JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member
        WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*'
    ) ELSE 0 END"""
CLASSIFICATION_TABLE = "ledger_semantic_classification"
CLASSIFICATION_DEFINITIONS = {
    "ledger_semantic_classification": "CREATE TABLE ledger_semantic_classification(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, action_id TEXT, session_id TEXT NOT NULL)",
    "ledger_semantic_classification_action": "CREATE INDEX ledger_semantic_classification_action ON ledger_semantic_classification(action_id,seq)",
    "ledger_semantic_classification_session": "CREATE INDEX ledger_semantic_classification_session ON ledger_semantic_classification(session_id,seq)",
    "ledger_semantic_classification_insert": "CREATE TRIGGER ledger_semantic_classification_insert AFTER INSERT ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
    "ledger_semantic_classification_update": "CREATE TRIGGER ledger_semantic_classification_update AFTER UPDATE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id OR seq=NEW.seq OR id=NEW.id; INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) SELECT NEW.seq,NEW.id,NEW.action_id,NEW.session_id WHERE CASE WHEN json_valid(NEW.data) THEN (SELECT count(*) FROM json_each(NEW.data) AS enclosing WHERE enclosing.key='data')>1 OR EXISTS (SELECT 1 FROM json_each(NEW.data) AS enclosing JOIN json_each(CASE WHEN enclosing.type='object' THEN enclosing.value ELSE '{}' END) AS member WHERE enclosing.key='data' AND member.key GLOB 'semantic_v[0-9]*') ELSE 0 END; END",
    "ledger_semantic_classification_delete": "CREATE TRIGGER ledger_semantic_classification_delete AFTER DELETE ON ledger BEGIN DELETE FROM ledger_semantic_classification WHERE seq=OLD.seq OR id=OLD.id; END"
}
RETIRED_CLASSIFICATION = {
    "ledger_semantic_candidates": [
        "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
        "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
        "CREATE INDEX ledger_semantic_candidates ON ledger(id,session_id,action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
    ],
    "ledger_semantic_action": [
        "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
        "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
        "CREATE INDEX ledger_semantic_action ON ledger(action_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
    ],
    "ledger_semantic_session": [
        "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0)",
        "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN (instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), '\"semantic_v')>0 OR instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'), char(92)||'u')>0 OR instr(substr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),instr(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'\"data\"')+6),'\"data\"')>0) ELSE 0 END",
        "CREATE INDEX ledger_semantic_session ON ledger(session_id,seq) WHERE CASE WHEN (instr(data, '\"semantic_v')>0 OR instr(data, char(92)||'u')>0 OR instr(substr(data,instr(data,'\"data\"')+6),'\"data\"')>0) AND json_valid(data) THEN json_type(json_remove(data,'$.data'),'$.data') IS NOT NULL OR (json_type(data,'$.data')='object' AND (instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), '\"semantic_v')>0 OR instr(json_extract(json_remove(data,'$.data.statement','$.data.evidence_ids','$.data.artifact_refs','$.data.verification','$.data.verdict'),'$.data'), char(92)||'u')>0)) ELSE 0 END"
    ]
}


def classification_objects(db):
    return db.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name GLOB 'ledger_semantic_*' OR tbl_name=? ORDER BY name", (CLASSIFICATION_TABLE,)).fetchall()


def normalized_sql(sql):
    return re.sub(r"\s+", " ", sql.strip())


def validate_ledger_shape(db):
    columns = db.execute("PRAGMA table_info(ledger)").fetchall()
    require([(row[1], row[2], row[3], row[5]) for row in columns] ==
            [("seq", "INTEGER", 0, 1), ("id", "TEXT", 1, 0), ("action_id", "TEXT", 0, 0),
             ("session_id", "TEXT", 1, 0), ("kind", "TEXT", 1, 0), ("data", "TEXT", 1, 0)],
            "Unsupported authoritative ledger schema")
    require(any(row[2] == 1 and row[4] == 0 and
                [column[2] for column in db.execute("SELECT * FROM pragma_index_info(?)", (row[1],))] == ["id"]
                for row in db.execute("PRAGMA index_list(ledger)")),
            "Unsupported authoritative ledger identity")


def validate_classification(db, install=False):
    validate_ledger_shape(db)
    objects = classification_objects(db)
    retired = [row for row in objects if row[1] in RETIRED_CLASSIFICATION]
    current = [row for row in objects if row[1] not in RETIRED_CLASSIFICATION]
    require(all(row[0] == "index" and row[2] == "ledger" and row[3] is not None and
                normalized_sql(row[3]) in [normalized_sql(sql) for sql in RETIRED_CLASSIFICATION[row[1]]]
                for row in retired), "Unknown retired semantic classification definition")
    if install and not current:
        for row in retired:
            db.execute("DROP INDEX " + row[1])
        for sql in CLASSIFICATION_DEFINITIONS.values():
            db.execute(sql)
        db.execute("INSERT INTO ledger_semantic_classification(seq,id,action_id,session_id) "
                   "SELECT seq,id,action_id,session_id FROM ledger WHERE " + REQUIRED_SEMANTIC)
        current = classification_objects(db)
        retired = []
    if current:
        require(not retired and len(current) == len(CLASSIFICATION_DEFINITIONS) + 1,
                "Incomplete semantic classification definitions")
        actual = {row[1]: row for row in current}
        for name, sql in CLASSIFICATION_DEFINITIONS.items():
            require(name in actual and actual[name][3] is not None and
                    normalized_sql(actual[name][3]) == normalized_sql(sql), "Wrong semantic classification definition")
        require(actual.get("sqlite_autoindex_ledger_semantic_classification_1") ==
                ("index", "sqlite_autoindex_ledger_semantic_classification_1", CLASSIFICATION_TABLE, None),
                "Wrong semantic classification identity")
        predicate = REQUIRED_SEMANTIC.replace("json_valid(data)", "json_valid(ledger.data)").replace("json_each(data)", "json_each(ledger.data)")
        require(not db.execute("SELECT 1 FROM ledger LEFT JOIN ledger_semantic_classification c ON c.seq=ledger.seq "
                               "WHERE ((" + predicate + ") IS NOT (c.seq IS NOT NULL)) "
                               "OR (c.seq IS NOT NULL AND (c.id IS NOT ledger.id OR c.action_id IS NOT ledger.action_id "
                               "OR c.session_id IS NOT ledger.session_id)) LIMIT 1").fetchone(),
                "Semantic classification differs from authoritative originals")
        require(not db.execute("SELECT 1 FROM ledger_semantic_classification c LEFT JOIN ledger ON ledger.seq=c.seq "
                               "WHERE ledger.seq IS NULL LIMIT 1").fetchone(), "Orphan semantic classification")
    return bool(current)


FORMAT = "loom-stopped-state/v1"
MANIFEST = "loom-state-manifest.json"
DATABASES = ("ledger.sqlite", "learning.sqlite")
SIDECARS = ("-wal", "-shm", "-journal")
# Mirror the runtime derivation, not a separate restore allowance. A report can
# inherit at most 32 public selections; each selection reserves one freeze page
# and a second validation within the ordinary 128-read budget.
INTERPRETATION_REPORT_LIMIT = 32
INTERPRETATION_ORIGINAL_LIMIT = INTERPRETATION_REPORT_LIMIT * ((128 - 20) // 2)
INTERPRETATION_DEPENDENCY_LIMIT = 100000
REQUIRED_TABLES = {
    # Historical sender/fence tables are optional in fresh installations.
    "ledger.sqlite": {
        "actions", "plans", "ledger", "focus", "action_versions",
    },
    "learning.sqlite": {"learning_candidates", "learning_trials"},
}
REQUIRED_COLUMNS = {
    "learning_candidates": {
        "id", "created_at", "author_session", "author_agent", "target_kind",
        "target_id", "base_sha256", "candidate_sha256", "content",
        "hypothesis", "evidence_refs", "status", "revised_from",
    },
    "learning_trials": {
        "id", "candidate_id", "recorded_at", "session_id", "agent",
        "observed_sha256", "observed_effect", "statement", "evidence_refs",
    },
}
# Mirrors evaluation schema v1 in src/evaluation-store.ts. No evaluation tables
# means legacy state; a partial schema must never be certified as that legacy.
EVALUATION_COLUMNS = {
    "learning_evaluation_schema": {"singleton", "version"},
    "learning_evaluation_batches": {
        "sequence", "id", "identity", "owner_session", "scope_key", "source_store_id",
        "boundary_json", "method_json", "membership_sha256", "revision", "previous_batch_id",
        "state", "blocked_reason", "claim_token", "worker_id", "lease_until_ms",
        "created_at", "updated_at", "report_id",
    },
    "learning_evaluation_members": {"batch_id", "key", "ordinal", "kind", "source_refs", "report_id"},
    "learning_evaluation_reports": {
        "id", "batch_id", "member_key", "slot", "created_at", "body_json", "qualifications_json", "sha256",
    },
    "learning_evaluation_dependencies": {"report_id", "source_key", "source_ref"},
    "learning_evaluation_invalidations": {"sequence", "batch_id", "source_key", "reason", "recorded_at"},
    "learning_evaluation_opportunities": {"session_id", "state", "reason", "generation", "updated_at"},
}
# Optional Stage 4 preparation is part of the same learning database. Any
# retained table requires its complete extension; absence is the legacy case.
EVALUATOR_COLUMNS = {
    "learning_evaluator_schema": {"singleton", "version"},
    "learning_evaluator_methods": {
        "id", "manifest_json", "manifest_sha256", "instruction_sha256",
    },
    "learning_evaluator_requests": {
        "batch_id", "slot", "method_id", "request_id", "data_json", "sha256", "created_at",
    },
}
# Frozen retrospective populations are immutable source descriptors under the
# existing EvaluationStore. They contain no original record bodies or grants.
RETROSPECTIVE_COLUMNS = {
    "learning_retrospective_schema": {"singleton", "version"},
    "learning_retrospective_populations": {
        "id", "owner_session", "owner_agent", "source_store_id", "manifest_sha256",
        "header_json", "contributors_json", "contains_private_reviews", "member_count",
        "metadata_sha256", "created_at",
    },
    "learning_retrospective_members": {"population_id", "key", "ordinal", "data_json"},
}
SUBJECT_COLUMNS = {
    "learning_subject_schema": {"singleton", "version"},
    "learning_subject_subjects": {"id", "owner_session", "source_store_id", "data_json", "sha256"},
    "learning_subject_activities": {"sequence", "subject_id", "session_id", "message_id", "call_id", "data_json", "sha256"},
    "learning_subject_descendants": {"session_id", "parent_session_id", "data_json", "sha256"},
}
DISPATCH_COLUMNS = {
    "learning_dispatch_schema": {"singleton", "version"},
    "learning_dispatch_bindings": {"id", "parent_session_id", "parent_dispatch_id", "session_id", "state", "data_json", "sha256"},
}
RECIPIENT_COLUMNS = {
    "learning_recipient_schema": {"singleton", "version"},
    "learning_recipient_enrollments": {"semantic_key", "session_id", "state", "data_json", "sha256"},
}
# Execution records are mirrors in the existing learning database, not a
# provider authority or spend pool. A retained preparation marker makes loss
# of this complete optional extension detectable without guessing nonexecution.
EXECUTION_COLUMNS = {
    "learning_execution_schema": {"singleton", "version"},
    "learning_execution_admissions": {
        "batch_id", "request_id", "attempt_id", "authority_id", "reservation_id",
        "semantic_key", "data_json", "sha256",
    },
    "learning_execution_receipts": {
        "batch_id", "sequence", "authority_id", "receipt_id", "data_json", "sha256",
    },
}
REVIEW_COLUMNS = {
    "review_store_identity": {"singleton", "store_id"},
    "review_requests": {"request_id", "requester_session", "data", "membership_data", "created_at"},
    "review_relationships": {"sequence", "id", "request_id", "data"},
    "review_issue_intents": {
        "sequence", "intent_key", "request_id", "attempt_id", "intent_data",
        "decision_ref", "decision_data", "state", "claimant_id",
        "rejection_reason", "native_outcome", "created_at", "claimed_at", "updated_at",
    },
    "review_issue_outcomes": {
        "sequence", "attempt_id", "status", "source_ref", "reason", "recorded_at",
    },
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def sha_text(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def object_text(values):
    return "{" + ",".join(encoded(key) + ":" + values[key] for key in sorted(values)) + "}"


def raw_object(text):
    """Read canonical contract fields without changing nested frozen bytes.

    Retain nested canonical value slices rather than recanonicalizing them with
    Python's different Unicode collation/float formatter. Top-level contract
    keys below are fixed ASCII, with identical canonical ordering in Loom.
    """
    require(isinstance(text, str) and len(text) <= 33554432 and text.startswith("{") and text.endswith("}"),
            "Invalid retrospective canonical mapping")
    decoder = json.JSONDecoder()
    result = {}
    offset = 1
    while offset < len(text) - 1:
        key, end = decoder.raw_decode(text, offset)
        require(isinstance(key, str) and key not in result and text[end:end + 1] == ":",
                "Invalid retrospective canonical mapping fields")
        start = end + 1
        _, offset = decoder.raw_decode(text, start)
        result[key] = text[start:offset]
        if text[offset:offset + 1] == ",":
            offset += 1
        else:
            require(offset == len(text) - 1, "Invalid retrospective canonical mapping suffix")
            break
    require(object_text(result) == text, "Noncanonical retrospective contract mapping")
    return result


def raw_array(text):
    """Retain exact canonical element bytes for descriptor/checksum checks."""
    require(isinstance(text, str) and len(text) <= 33554432 and text.startswith("[") and text.endswith("]"),
            "Invalid retrospective canonical array")
    decoder = json.JSONDecoder()
    result, offset = [], 1
    while offset < len(text) - 1:
        start = offset
        _, offset = decoder.raw_decode(text, start)
        result.append(text[start:offset])
        if text[offset:offset + 1] == ",":
            offset += 1
        else:
            require(offset == len(text) - 1, "Invalid retrospective canonical array suffix")
            break
    require("[" + ",".join(result) + "]" == text, "Noncanonical retrospective contract array")
    return result


def shape(value, fields, optional=()):
    require(isinstance(value, dict) and set(fields) <= set(value) <= set(fields) | set(optional),
            "Invalid retrospective contract fields")


def subject_frontier(value):
    shape(value, ("ledger", "objectives", "objective_links", "review_requests", "review_relationships"))
    require(all(type(n) is int and 0 <= n <= 9007199254740991 for n in value.values()), "Invalid evaluation subject frontier")
    return value


def subject_target(value):
    shape(value, ("kind", "id"))
    require(value["kind"] in ("session", "action", "objective") and isinstance(value["id"], str)
            and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", value["id"]), "Invalid evaluation subject target")
    return value


def subject_participation(value, namespace):
    shape(value, ("source_store_id", "participants", "unresolved"))
    require(value["source_store_id"] == namespace and isinstance(value["participants"], list)
            and isinstance(value["unresolved"], list) and len(value["participants"]) + len(value["unresolved"]) <= 64,
            "Invalid engineering participation")
    identifier = lambda item: isinstance(item, str) and bool(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", item))
    rows = {}
    for participant in value["participants"]:
        shape(participant, ("dispatch_id", "parent_dispatch_id", "parent_session_id", "session_id", "after", "through"))
        after, through = subject_frontier(participant["after"]), subject_frontier(participant["through"])
        require(all(after[key] <= through[key] for key in after), "Engineering participant interval is reversed")
    for unresolved in value["unresolved"]:
        shape(unresolved, ("dispatch_id", "parent_dispatch_id", "parent_session_id", "reason"), ("session_id",))
        require(isinstance(unresolved["reason"], str) and unresolved["reason"].strip() and len(unresolved["reason"]) <= 2000
                and not re.search(r"[\x00-\x1f]", unresolved["reason"]), "Invalid engineering dispatch qualification")
    for row in value["participants"] + value["unresolved"]:
        require(identifier(row["dispatch_id"]) and identifier(row["parent_session_id"])
                and (row["parent_dispatch_id"] is None or identifier(row["parent_dispatch_id"]))
                and ("session_id" not in row or identifier(row["session_id"])) and row["dispatch_id"] not in rows,
                "Invalid or duplicate engineering dispatch identity")
        rows[row["dispatch_id"]] = row
    for row in rows.values():
        ancestor = rows.get(row["parent_dispatch_id"])
        require(ancestor is None or "session_id" not in ancestor or ancestor["session_id"] == row["parent_session_id"],
                "Engineering dispatch parent mismatch")
        seen, parent = {row["dispatch_id"]}, row["parent_dispatch_id"]
        while parent is not None:
            require(parent not in seen, "Engineering dispatch ancestry cycle")
            seen.add(parent)
            parent = rows.get(parent, {}).get("parent_dispatch_id")
    return value


def participant_cursors(value, participation):
    require(isinstance(value, list) and len(value) <= 64, "Invalid engineering participant cursors")
    participants = participation.get("participants", []) if participation else []
    require([item.get("dispatch_id") for item in value] == [item["dispatch_id"] for item in participants],
            "Engineering participant cursor membership mismatch")
    for cursor, participant in zip(value, participants):
        shape(cursor, ("dispatch_id", "through", "owner"))
        through = subject_frontier(cursor["through"])
        require(type(cursor["owner"]) is int and 0 <= cursor["owner"] <= 4
                and all(participant["after"][key] <= through[key] <= participant["through"][key] for key in through),
                "Engineering participant cursor exceeds its dispatch interval")
    return value


def dispatch_cursor(value):
    shape(value, ("order", "position"))
    require(all(type(item) is int and 0 <= item <= 9007199254740991 for item in value.values()),
            "Invalid engineering dispatch continuation")
    return value["order"], value["position"]


def merged_participation(previous, current):
    if previous is None and current is None:
        return None
    namespace = (current or previous)["source_store_id"]
    require(previous is None or previous["source_store_id"] == namespace, "Incremental participant source namespace changed")
    participants = {item["dispatch_id"]: item for item in (current or {}).get("participants", [])}
    for prior in (previous or {}).get("participants", []):
        latest = participants.get(prior["dispatch_id"])
        if latest is None:
            participants[prior["dispatch_id"]] = prior
            continue
        require({key: value for key, value in prior.items() if key != "through"}
                == {key: value for key, value in latest.items() if key != "through"}, "Incremental participant identity changed")
        participants[prior["dispatch_id"]] = {**latest, "through": {
            key: max(latest["through"][key], prior["through"][key]) for key in latest["through"]}}
    return {"source_store_id": namespace, "participants": list(participants.values()), "unresolved": [
        item for item in (current or {}).get("unresolved", []) if item["dispatch_id"] not in participants]}


def subject_cutoff(value, frontier, target):
    require(isinstance(value, dict), "Invalid evaluation subject cutoff")
    if value.get("kind") == "point-in-time":
        shape(value, ("kind",))
        return
    shape(value, ("kind", "record"))
    ref = value["record"]
    shape(ref, ("id", "kind", "required", "revision", "session_id", "sha256"))
    require(value["kind"] == "recorded-completion" and ref["kind"] == "ledger-record" and ref["required"] is True
            and isinstance(ref["revision"], str) and re.fullmatch(r"[1-9][0-9]*", ref["revision"])
            and int(ref["revision"]) == frontier["ledger"] and isinstance(ref["sha256"], str)
            and re.fullmatch(r"[a-f0-9]{64}", ref["sha256"]), "Invalid evaluation completion original")
    for field in ("id", "session_id"):
        require(isinstance(ref[field], str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", ref[field]),
                "Invalid evaluation completion identity")
    require(target["kind"] != "session" or target["id"] == ref["session_id"], "Evaluation completion Session mismatch")


def subject_integrity(db, ledger_store_id, has_execution):
    """Validate boundary and causal-purpose records without fetching history."""
    marker = db.execute("SELECT singleton,version FROM learning_subject_schema").fetchall()
    require(marker == [(1, 1)], "Missing or unsupported evaluation subject schema marker")
    identifier = lambda value: isinstance(value, str) and bool(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", value))
    plain = lambda value, limit=8000: isinstance(value, str) and bool(value.strip()) and len(value) <= limit and not re.search(r"[\x00-\x1f]", value)
    fingerprint = lambda value: isinstance(value, str) and bool(re.fullmatch(r"[a-f0-9]{64}", value))
    def invocation(value):
        shape(value, ("session_id", "message_id", "call_id"))
        require(all(identifier(v) for v in value.values()), "Invalid evaluation invocation")
        return tuple(value[key] for key in ("session_id", "message_id", "call_id"))
    subjects, invocations = {}, set()
    for identity, owner, namespace, text, fingerprint_value in db.execute(
            "SELECT id,owner_session,source_store_id,data_json,sha256 FROM learning_subject_subjects"):
        require(isinstance(text, str) and len(text) <= 180000 and sha_text(text) == fingerprint_value,
                "Evaluation subject integrity mismatch")
        fields, value = raw_object(text), json.loads(text)
        shape(value, ("format", "source_store_id", "owner_session", "established_by", "target", "question", "cutoff", "through", "origin", "subject_id", "created_at"), ("namespace_frontier", "participation"))
        require(value["format"] == "loom-evaluation-subject/v1" and value["subject_id"] == identity
                and value["owner_session"] == owner and value["source_store_id"] == namespace == ledger_store_id
                and identifier(owner) and identifier(namespace) and plain(value["question"]), "Invalid evaluation subject owner")
        shape(value["established_by"], ("session_id", "agent"))
        require(value["established_by"]["session_id"] == owner and plain(value["established_by"]["agent"], 200), "Invalid subject author")
        frontier, target = subject_frontier(value["through"]), subject_target(value["target"])
        if "participation" in value:
            require(target["kind"] == "session", "Engineering participation requires a Session subject")
            subject_participation(value["participation"], namespace)
        if "namespace_frontier" in value:
            namespace_frontier = subject_frontier(value["namespace_frontier"])
            require(all(frontier[key] <= namespace_frontier[key] for key in frontier), "Evaluation subject exceeds namespace frontier")
            require(target["kind"] == "session" or all(namespace_frontier[key] == frontier[key] for key in ("ledger", "objectives", "objective_links")),
                    "Evaluation subject namespace domain mismatch")
        subject_cutoff(value["cutoff"], frontier, target)
        require("namespace_frontier" not in value or value["cutoff"]["kind"] != "recorded-completion"
                or value["namespace_frontier"]["ledger"] == frontier["ledger"], "Evaluation namespace exceeds recorded completion")
        require(plain(value["created_at"], 64), "Invalid subject timestamp")
        datetime.fromisoformat(value["created_at"].replace("Z", "+00:00"))
        origin = value["origin"]
        require(isinstance(origin, dict), "Invalid subject origin")
        if origin.get("kind") == "explicit-selection":
            shape(origin, ("kind",))
        elif origin.get("kind") == "native-invocation":
            shape(origin, ("kind", "invocation"))
            call = invocation(origin["invocation"])
            require(call[0] == owner, "Subject origin owner mismatch")
            invocations.add(call)
        else:
            shape(origin, ("kind", "method", "after"))
            shape(origin["method"], ("id", "instruction_sha256"))
            after = subject_frontier(origin["after"])
            require(origin["kind"] == "automatic-checkpoint" and target == {"kind": "session", "id": owner}
                    and all(after[key] <= frontier[key] for key in frontier) and plain(origin["method"]["id"], 200)
                    and fingerprint(origin["method"]["instruction_sha256"]), "Invalid automatic subject origin")
        proposal = {key: raw for key, raw in fields.items() if key not in ("subject_id", "created_at")}
        require(identity == "subject-" + sha_text(object_text(proposal)), "Evaluation subject identity mismatch")
        subjects[identity] = {**value, "sha256": fingerprint_value}
    for sequence, subject_id, session, message, call_id, text, fingerprint_value in db.execute(
            "SELECT sequence,subject_id,session_id,message_id,call_id,data_json,sha256 FROM learning_subject_activities"):
        require(type(sequence) is int and sequence > 0 and isinstance(text, str) and len(text) <= 32768
                and sha_text(text) == fingerprint_value, "Invalid evaluation activity integrity")
        raw_object(text)
        value = json.loads(text)
        shape(value, ("actor", "subject_id", "invocation", "phase", "outcome", "returned_bytes", "elapsed_ms", "detail", "recorded_at"))
        shape(value["actor"], ("session_id", "agent"))
        require(value["actor"]["session_id"] == session and identifier(session) and plain(value["actor"]["agent"], 200)
                and value["subject_id"] == subject_id and (subject_id is None or subject_id in subjects and subjects[subject_id]["owner_session"] == session)
                and value["phase"] in ("preparation", "evidence-retrieval", "research", "evaluation", "publication", "review")
                and value["outcome"] in ("started", "succeeded", "failed", "denied", "cancelled"), "Invalid evaluation activity provenance")
        if value["invocation"] is None:
            require(message is None and call_id is None, "Evaluation activity invocation mismatch")
        else:
            call = invocation(value["invocation"])
            require(call == (session, message, call_id), "Evaluation activity invocation mismatch")
            invocations.add(call)
        for field in ("returned_bytes", "elapsed_ms"):
            require(value[field] is None or type(value[field]) is int and 0 <= value[field] <= 9007199254740991, "Invalid activity resource accounting")
        require(value["detail"] is None or plain(value["detail"], 2000), "Invalid evaluation activity detail")
        datetime.fromisoformat(value["recorded_at"].replace("Z", "+00:00"))
    admitted = set()
    if db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='learning_recipient_enrollments'").fetchone():
        admitted.update(row[0] for row in db.execute("SELECT session_id FROM learning_recipient_enrollments WHERE session_id IS NOT NULL"))
    if has_execution:
        for text, fingerprint_value in db.execute("SELECT data_json,sha256 FROM learning_execution_admissions"):
            require(sha_text(text) == fingerprint_value, "Evaluation admission integrity mismatch")
            value = json.loads(text)
            admitted.add(value["grant"]["recipient"]["session_id"])
    descendants = {}
    for child, parent, text, fingerprint_value in db.execute("SELECT session_id,parent_session_id,data_json,sha256 FROM learning_subject_descendants"):
        require(identifier(child) and identifier(parent) and child != parent and isinstance(text, str)
                and len(text) <= 32768 and sha_text(text) == fingerprint_value, "Invalid learning descendant integrity")
        raw_object(text)
        value = json.loads(text)
        shape(value, ("kind", "parent", "child_session_id", "native_parent_session_id"))
        require(value["child_session_id"] == child and value["native_parent_session_id"] == parent, "Learning descendant identity mismatch")
        if value["kind"] == "native-invocation-descendant":
            require(invocation(value["parent"])[0] == parent, "Learning invocation parent mismatch")
        else:
            require(value["kind"] == "native-session-descendant" and value["parent"] is None, "Invalid learning descendant provenance")
        descendants[child] = value
    def established(session, seen):
        if session in admitted:
            return True
        require(session not in seen and len(seen) < 64, "Invalid learning descendant ancestry")
        value = descendants.get(session)
        if value is None:
            return False
        if value["parent"] is not None and invocation(value["parent"]) in invocations:
            return True
        return established(value["native_parent_session_id"], seen | {session})
    require(all(established(child, set()) for child in descendants), "Learning descendant has no trusted origin")
    return subjects


def incremental_integrity(db, ledger_store_id, subjects, preparations=None, issues=None):
    """Close successful cursor bindings using the existing batch/report store."""
    fields = ("id", "sequence", "owner_session", "source_store_id", "scope_key", "identity", "boundary_json", "method_json",
              "membership_sha256", "state", "report_id", "previous_batch_id", "revision")
    batches = {row[0]: dict(zip(fields, row)) for row in db.execute("SELECT " + ",".join(fields) + " FROM learning_evaluation_batches")}
    preparations, issues = preparations or {}, issues or {}
    # Cursor history grows continuously. Index each owner/method once instead
    # of scanning every batch again for every predecessor and prefix check.
    grouped = {}
    for row in batches.values():
        grouped.setdefault((row["owner_session"], row["scope_key"]), []).append(row)
    previous_complete, completed, sequences = {}, {}, {}
    for key, rows in grouped.items():
        rows.sort(key=lambda row: row["sequence"])
        last, committed = None, []
        for row in rows:
            previous_complete[row["id"]] = last
            if row["state"] == "complete":
                last = row
                committed.append(row)
        completed[key], sequences[key] = committed, [row["sequence"] for row in committed]
    def integer(value, maximum=9007199254740991):
        return type(value) is int and 0 <= value <= maximum
    def vector(boundary, prefix):
        return subject_frontier({key: boundary.get(prefix + "_" + key)
            for key in ("ledger", "objectives", "objective_links", "review_requests", "review_relationships")})
    # Supported stopped recovery copies database bytes, preserving rowids as
    # physical continuation positions rather than portable import identities.
    dispatches = {}
    if db.execute("SELECT 1 FROM sqlite_schema WHERE name='learning_dispatch_bindings'").fetchone():
        dispatches = {value["dispatch_id"]: (position, value) for position, text in db.execute(
            "SELECT rowid,data_json FROM learning_dispatch_bindings") for value in [json.loads(text)]}
    ordered = {}
    def dispatch_order(root, ident):
        key = root, ident
        if key in ordered:
            return ordered[key]
        position, value = dispatches[ident]
        if value["state"] != "settled":
            ordered[key] = None
            return None
        current, ancestors, order = value, [], value.get("settled_order", 0)
        while current["parent_dispatch_id"] is not None:
            parent = dispatches[current["parent_dispatch_id"]][1]
            if parent["state"] != "settled":
                ordered[key] = None
                return None
            order = max(order, parent.get("settled_order", 0))
            if parent["session_id"] == root:
                ordered[key] = ((order, position), ancestors)
                return ordered[key]
            ancestors.insert(0, parent["dispatch_id"])
            current = parent
        ordered[key] = ((order, position), ancestors) if current["parent_session_id"] == root else None
        return ordered[key]
    def dispatch_page(subject, after):
        root = subject["target"]["id"]
        participants = subject.get("participation", {}).get("participants", [])
        namespace = dict(subject.get("namespace_frontier", subject["through"]))
        for item in participants:
            for key in namespace:
                namespace[key] = max(namespace[key], item["through"][key])
        ids, covered, through = {item["dispatch_id"] for item in participants}, set(), after
        for item in participants:
            info = dispatch_order(root, item["dispatch_id"])
            require(info is not None, "Engineering dispatch continuation is outside the selected Session")
            cursor, ancestors = info
            original = dispatches[item["dispatch_id"]][1]
            expected = {key: original[key] for key in ("dispatch_id", "parent_dispatch_id", "parent_session_id", "session_id", "after")}
            expected["through"] = {key: min(original["through"][key], namespace[key]) for key in namespace}
            require(item == expected and set(ancestors) <= ids, "Engineering dispatch continuation identity changed")
            if cursor <= after:
                covered.add(item["dispatch_id"])
            through = max(through, cursor)
        if through > after:
            expected_ids = set()
            for ident, (_, original) in dispatches.items():
                info = dispatch_order(root, ident)
                if info is not None and after < info[0] <= through and all(original["after"][key] <= namespace[key] for key in namespace):
                    expected_ids.add(ident)
            require(expected_ids == ids - covered, "Engineering dispatch continuation skips unprocessed participation")
        return covered, through
    processed_participations = {}
    def processed_checkpoint(row):
        if row["id"] not in processed_participations:
            boundary = json.loads(row["boundary_json"])
            participation = subjects[boundary["subject_id"]].get("participation")
            processed = None
            if participation is not None:
                cursors = participant_cursors(json.loads(boundary["participant_through"]), participation)
                processed = {**participation, "participants": [{**item, "through": cursor["through"]}
                    for item, cursor in zip(participation["participants"], cursors)]}
            processed_participations[row["id"]] = processed
        return processed_participations[row["id"]]
    for batch in batches.values():
        deterministic = batch["scope_key"].startswith("incremental-session-evidence/")
        interpretation = batch["scope_key"].startswith("incremental-interpretation/")
        if not deterministic and not interpretation:
            continue
        boundary, method = json.loads(batch["boundary_json"]), json.loads(batch["method_json"])
        raw_object(batch["boundary_json"]); raw_object(batch["method_json"])
        shape(method, ("id", "instruction_sha256"))
        require(batch["source_store_id"] == ledger_store_id and batch["scope_key"].split("/", 1)[1] == sha_text(batch["method_json"]),
                "Incremental method scope or source owner mismatch")
        predecessor = batches.get(batch["previous_batch_id"]) if batch["previous_batch_id"] is not None else None
        require((batch["previous_batch_id"] is None and batch["revision"] == 1) or
                (predecessor is not None and predecessor["owner_session"] == batch["owner_session"]
                 and predecessor["scope_key"] == batch["scope_key"] and predecessor["source_store_id"] == batch["source_store_id"]
                 and predecessor["sequence"] < batch["sequence"] and batch["revision"] == predecessor["revision"] + 1),
                "Incremental predecessor chain mismatch")
        previous = previous_complete[batch["id"]]
        previous_boundary = json.loads(previous["boundary_json"]) if previous else None
        subject = subjects.get(boundary.get("subject_id"))
        require(subject is not None and subject["sha256"] == boundary.get("subject_sha256")
                and subject["owner_session"] == batch["owner_session"] and subject["origin"]["kind"] == "automatic-checkpoint"
                and subject["origin"]["method"] == method, "Incremental subject origin mismatch")
        require("namespace_frontier" not in subject or isinstance(boundary.get("namespace_through"), str),
                "Incremental namespace checkpoint unavailable")
        namespace_through = subject_frontier(json.loads(boundary["namespace_through"])) if "namespace_through" in boundary else None
        if deterministic:
            ranges = {prefix: subject_frontier({key: boundary.get(prefix + "_" + key) for key in subject["through"]})
                      for prefix in ("from", "through", "observed")}
            require(ranges["observed"] == subject["through"] and ranges["from"] == subject["origin"]["after"]
                    and all(ranges["from"][key] <= ranges["through"][key] <= ranges["observed"][key] for key in ranges["from"]),
                    "Incremental evidence boundary mismatch")
            if namespace_through is not None:
                ceiling = subject.get("namespace_frontier", subject["through"])
                require(all(ranges["through"][key] <= namespace_through[key] <= ceiling[key] for key in ceiling),
                        "Incremental namespace exceeds captured subject frontier")
            require(("from_owner" in boundary) == ("through_owner" in boundary)
                    and integer(boundary.get("from_owner", 0), 4) and integer(boundary.get("through_owner", 0), 4),
                    "Invalid incremental source owner cursor")
            require(boundary.get("previous_checkpoint") == (previous["id"] if previous else "")
                    and ranges["from"] == (vector(previous_boundary, "through") if previous else dict.fromkeys(ranges["from"], 0))
                    and boundary.get("from_owner", 0) == (previous_boundary.get("through_owner", 0) if previous else 0),
                    "Incremental successful predecessor cursor mismatch")
            for count in ("new_sources", "excluded_sources", "examined_sources", "classification_sequence"):
                require(integer(boundary.get(count)), "Invalid incremental coverage counter")
            require(boundary["new_sources"] + boundary["excluded_sources"] == boundary["examined_sources"],
                    "Incremental examined evidence accounting mismatch")
            participation = subject.get("participation")
            participant_from = participant_through = []
            has_dispatch = "dispatch_from" in boundary or "dispatch_through" in boundary
            require(("dispatch_from" in boundary) == ("dispatch_through" in boundary), "Engineering dispatch continuation checkpoint unavailable")
            require(previous_boundary is None or "dispatch_through" not in previous_boundary or has_dispatch,
                    "Engineering dispatch continuation checkpoint disappeared")
            previous_dispatch_from = dispatch_cursor(json.loads(previous_boundary["dispatch_from"])) if previous_boundary and "dispatch_from" in previous_boundary else (0, 0)
            previous_dispatch_through = dispatch_cursor(json.loads(previous_boundary["dispatch_through"])) if previous_boundary and "dispatch_through" in previous_boundary else (0, 0)
            retired = previous_dispatch_from != previous_dispatch_through
            previous_cursors = json.loads(previous_boundary.get("participant_through", "[]")) if previous_boundary and not retired else []
            prior = {item["dispatch_id"]: item for item in previous_cursors}
            covered = set()
            if has_dispatch:
                dispatch_from = dispatch_cursor(json.loads(boundary["dispatch_from"]))
                dispatch_through = dispatch_cursor(json.loads(boundary["dispatch_through"]))
                require(dispatch_from == previous_dispatch_through, "Engineering dispatch continuation successful predecessor mismatch")
                covered, selected_dispatch_through = dispatch_page(subject, dispatch_from)
            if participation is not None:
                require(isinstance(boundary.get("participant_from"), str) and isinstance(boundary.get("participant_through"), str)
                        and boundary.get("participation_sha256") == sha_text(encoded(participation)),
                        "Engineering participant snapshot mismatch")
                participant_from = participant_cursors(json.loads(boundary["participant_from"]), participation)
                participant_through = participant_cursors(json.loads(boundary["participant_through"]), participation)
                require(set(prior) <= {item["dispatch_id"] for item in participation["participants"]},
                        "Committed engineering participant is no longer established")
                for item in participation["participants"]:
                    if item["dispatch_id"] in covered and item["dispatch_id"] not in prior:
                        prior[item["dispatch_id"]] = {"dispatch_id": item["dispatch_id"], "through": item["through"], "owner": 0}
                expected_from = [prior.get(item["dispatch_id"], {"dispatch_id": item["dispatch_id"], "through": item["after"], "owner": 0})
                                 for item in participation["participants"]]
                require(participant_from == expected_from and all(all(before["through"][key] <= after["through"][key]
                        for key in before["through"]) for before, after in zip(participant_from, participant_through)),
                        "Engineering participant successful cursor mismatch")
                group_ids = {""} | {item["dispatch_id"] for item in participant_from}
                previous_group = previous_boundary.get("through_group", "") if previous_boundary and not retired else ""
                expected_group = previous_group if previous_group in group_ids else ""
                require(boundary.get("from_group") in group_ids and boundary.get("through_group") in group_ids
                        and boundary["from_group"] == expected_group
                        and integer(boundary.get("participant_private_reviews_excluded"))
                        and boundary["participant_private_reviews_excluded"] <= boundary["excluded_sources"],
                        "Invalid participant scheduling or review coverage")
            else:
                require(not any(key in boundary for key in ("participation_sha256", "participant_from", "participant_through",
                        "from_group", "through_group", "participant_private_reviews_excluded")), "Participant checkpoint has no subject")
                require(not prior, "Committed engineering participant is no longer established")
            if has_dispatch:
                complete = all(item["through"] == cursor["through"] for item, cursor in zip(
                    (participation or {}).get("participants", []), participant_through))
                require(dispatch_through == (selected_dispatch_through if complete else dispatch_from),
                        "Engineering dispatch continuation advanced before its exact page completed")
                require(all(cursor["through"] == next(item["through"] for item in participation["participants"]
                        if item["dispatch_id"] == cursor["dispatch_id"]) for cursor in participant_from if cursor["dispatch_id"] in covered),
                        "Committed engineering ancestor context would be reprocessed")
        else:
            ranges = {prefix: subject_frontier(json.loads(boundary[prefix + "_frontier"])) for prefix in ("from", "through")}
            require(ranges["from"] == subject["origin"]["after"] and ranges["through"] == subject["through"]
                    and all(ranges["from"][key] <= ranges["through"][key] for key in ranges["from"]), "Interpretation cursor boundary mismatch")
            if namespace_through is not None:
                require(namespace_through == subject.get("namespace_frontier", subject["through"]),
                        "Interpretation namespace checkpoint mismatch")
            require(boundary["kind"] in ("interpreted", "no-eligible-change") and type(boundary["from_sequence"]) is int
                    and type(boundary["through_sequence"]) is int and 0 <= boundary["from_sequence"] < boundary["through_sequence"],
                    "Invalid interpretation checkpoint sequence")
            require(boundary["from_sequence"] == (previous_boundary["through_sequence"] if previous else 0)
                    and ranges["from"] == (json.loads(previous_boundary["through_frontier"]) if previous else dict.fromkeys(ranges["from"], 0)),
                    "Interpretation successful predecessor cursor mismatch")
            previous_model = None
            if previous:
                if previous_boundary["kind"] == "interpreted":
                    saved = db.execute("SELECT body_json FROM learning_evaluation_reports WHERE id=?", (previous["report_id"],)).fetchone()
                    require(saved is not None, "Missing previous interpretation checkpoint report")
                    previous_model = json.loads(saved[0]).get("interpretation")
                else:
                    previous_model = json.loads(previous_boundary["previous_interpretation"])
            require(json.loads(boundary["previous_interpretation"]) == previous_model,
                    "Interpretation previous report chain mismatch")
            sources = json.loads(boundary["source_batches"])
            require(isinstance(sources, list) and 1 <= len(sources) <= 64, "Invalid interpretation checkpoint prefix")
            previous_sequence = boundary["from_sequence"]
            source_scope = None
            for source in sources:
                shape(source, ("batch_id", "report_id", "sha256"))
                original = batches.get(source["batch_id"])
                require(original is not None and original["owner_session"] == batch["owner_session"]
                        and original["source_store_id"] == ledger_store_id and original["scope_key"].startswith("incremental-session-evidence/")
                        and original["state"] == "complete" and original["report_id"] == source["report_id"]
                        and previous_sequence < original["sequence"] <= boundary["through_sequence"], "Interpretation source checkpoint mismatch")
                receipt = db.execute("SELECT sha256 FROM learning_evaluation_reports WHERE id=?", (source["report_id"],)).fetchone()
                require(receipt is not None and receipt[0] == source["sha256"], "Interpretation source report mismatch")
                require(source_scope is None or source_scope == original["scope_key"], "Mixed deterministic source methods")
                source_scope = original["scope_key"]
                previous_sequence = original["sequence"]
            require(previous_sequence == boundary["through_sequence"], "Interpretation cursor skips its last checkpoint")
            key = (batch["owner_session"], source_scope)
            start = bisect_right(sequences[key], boundary["from_sequence"])
            end = bisect_right(sequences[key], boundary["through_sequence"])
            require(end - start == len(sources), "Interpretation cursor skips or substitutes a committed source checkpoint")
            prefix = completed[key][start:end]
            require([source["batch_id"] for source in sources] == [row["id"] for row in prefix]
                    and ranges["through"] == vector(json.loads(prefix[-1]["boundary_json"]), "through"),
                    "Interpretation cursor skips or substitutes a committed source checkpoint")
            if namespace_through is not None:
                last_boundary = json.loads(prefix[-1]["boundary_json"])
                expected_namespace = subject_frontier(json.loads(last_boundary["namespace_through"])) if "namespace_through" in last_boundary else vector(last_boundary, "through")
                require(namespace_through == expected_namespace, "Interpretation widened its source namespace checkpoint")
            coverage = None
            for row in prefix:
                coverage = merged_participation(coverage, processed_checkpoint(row))
            selected_refs = set(interpretation_source_refs([ref for (text,) in db.execute(
                "SELECT source_refs FROM learning_evaluation_members WHERE batch_id=?", (batch["id"],)) for ref in raw_array(text)]).values())
            last_report = db.execute("SELECT body_json FROM learning_evaluation_reports WHERE id=?", (prefix[-1]["report_id"],)).fetchone()
            require(last_report is not None, "Increment source checkpoint unavailable")
            retained_work = json.loads(last_report[0])["retained"]
            for item in retained_work["concerns"] + retained_work["unfinished"]:
                source_ref = item["source"]
                source_text = object_text({key: encoded(value) for key, value in source_ref.items()})
                if source_ref.get("session_id") == batch["owner_session"] or source_text not in selected_refs:
                    continue
                origin = item["origin"]
                original = batches.get(origin["batch_id"])
                own_sources = db.execute("SELECT source_refs FROM learning_evaluation_members WHERE batch_id=? AND key=?",
                    (origin["batch_id"], origin["member_key"])).fetchone()
                refs = json.loads(own_sources[0]) if own_sources else []
                require(original is not None and original["owner_session"] == batch["owner_session"]
                        and original["source_store_id"] == ledger_store_id and original["scope_key"] == source_scope
                        and original["state"] == "complete" and original["sequence"] <= prefix[-1]["sequence"]
                        and integer(origin["source_index"], 31) and origin["source_index"] < len(refs)
                        and refs[origin["source_index"]] == source_ref, "Retained incremental original member binding mismatch")
                processed = processed_checkpoint(original)
                axis = {"ledger-record": "ledger", "objective": "objectives", "objective-link": "objective_links",
                        "review-request": "review_requests", "review-relationship": "review_relationships"}.get(source_ref["kind"])
                position = int(source_ref["revision"])
                participant = next((part for part in (processed or {}).get("participants", [])
                    if part["session_id"] == source_ref["session_id"] and axis
                    and part["after"][axis] < position <= part["through"][axis]), None)
                require(participant is not None, "Retained incremental original exceeds its participant checkpoint")
                participants, parent = [participant], participant["parent_dispatch_id"]
                while parent is not None:
                    ancestor = next((part for part in processed["participants"] if part["dispatch_id"] == parent), None)
                    if ancestor is None:
                        break
                    participants.insert(0, ancestor)
                    parent = ancestor["parent_dispatch_id"]
                coverage = merged_participation({"source_store_id": ledger_store_id, "participants": participants, "unresolved": []}, coverage)
            if coverage is not None:
                subject_participation(coverage, ledger_store_id)
                require(subject.get("participation") == coverage, "Interpretation widened its engineering participant checkpoint")
            else:
                require("participation" not in subject, "Interpretation added later engineering participants")
            manifest_text = boundary.get("method_manifest")
            method_manifest = json.loads(manifest_text) if isinstance(manifest_text, str) else None
            require(isinstance(method_manifest, dict) and method["id"] == "evaluator/v1/" + sha_text(manifest_text)
                    and method["instruction_sha256"] == method_manifest.get("instruction_bundle", {}).get("sha256"),
                    "Interpretation method manifest mismatch")
            for count in ("new_sources", "earlier_context_sources"):
                require(integer(boundary.get(count)), "Invalid interpretation coverage counter")
            retained = preparations.get(boundary.get("prepared_batch_id"))
            if boundary["kind"] == "interpreted":
                require(retained is not None and retained["batch"]["owner_session"] == batch["owner_session"]
                        and retained["batch"]["method_json"] == batch["method_json"]
                        and retained["request"]["source"]["population_id"] == boundary.get("population_id")
                        and retained["population"]["manifest_sha256"] == boundary.get("population_sha256")
                        and retained["population"]["selection"].get("subject_id") == subject["subject_id"]
                        and retained["population"]["selection"].get("subject_sha256") == subject["sha256"]
                        and retained["request"]["request_id"] == boundary.get("request_id")
                        and retained["request"]["manifest_sha256"] == boundary.get("manifest_sha256")
                        and retained["values"]["budget_policy"] == boundary.get("budget_policy"),
                        "Interpretation pending preparation binding mismatch")
                intent_key = object_text({"kind": encoded("initial"), "request_id": encoded(boundary["request_id"])})
                initial = [item for item in issues.get(boundary["request_id"], []) if item["intent_key"] == intent_key]
                require(len(initial) == 1 and initial[0]["attempt_id"] == boundary.get("attempt_id"),
                        "Interpretation preparation attempt mismatch")
            else:
                require(all(boundary.get(key) == "" for key in ("population_id", "population_sha256", "prepared_batch_id",
                    "request_id", "manifest_sha256", "attempt_id")) and boundary["new_sources"] == 0,
                    "No-inference checkpoint has execution pins or unprocessed eligible change")
        members = db.execute("SELECT key,ordinal,kind,source_refs,report_id FROM learning_evaluation_members WHERE batch_id=? ORDER BY ordinal", (batch["id"],)).fetchall()
        require(members and len(members) <= 100000, "Missing incremental frozen membership")
        texts = []
        for ordinal, (key, actual, kind, refs, report) in enumerate(members, 1):
            require(actual == ordinal and kind in ("session", "objective"), "Invalid incremental member order or kind")
            normalized = interpretation_source_refs(raw_array(refs))
            require(refs == "[" + ",".join(normalized.values()) + "]", "Noncanonical incremental member sources")
            texts.append(object_text({"key": encoded(key), "kind": encoded(kind), "source_refs": refs}))
        membership = sha_text("[" + ",".join(texts) + "]")
        member_sources = {row[0]: raw_array(row[3]) for row in members}
        frozen_sources = [source for values in member_sources.values() for source in values]
        if interpretation and boundary["kind"] == "interpreted":
            population_sources = [source for _, values in retained["population"]["members"] for source in raw_array(values)]
            require(interpretation_source_refs(frozen_sources) == interpretation_source_refs(population_sources),
                    "Interpretation checkpoint frozen population mismatch")
        require(membership == batch["membership_sha256"], "Incremental membership digest mismatch")
        identity = sha_text(object_text({"owner": encoded(batch["owner_session"]), "scope": encoded(batch["scope_key"]),
            "namespace": encoded(batch["source_store_id"]), "boundary": batch["boundary_json"], "method": batch["method_json"], "membership": encoded(membership)}))
        require(identity == batch["identity"], "Incremental batch identity mismatch")
        if batch["state"] == "complete":
            require(batch["report_id"] is not None and all(row[4] is not None for row in members), "Incomplete successful incremental checkpoint")
        reports = db.execute("SELECT id,member_key,slot,body_json,qualifications_json,sha256 FROM learning_evaluation_reports WHERE batch_id=?", (batch["id"],)).fetchall()
        if batch["state"] == "complete":
            require(len(reports) == len(members) + 1, "Incremental report population mismatch")
        for report_id, member, slot, body_text, qualifications, checksum in reports:
            require(slot == ("overall" if member is None else "member:" + member), "Incremental report slot mismatch")
            refs = db.execute("SELECT source_key,source_ref FROM learning_evaluation_dependencies WHERE report_id=? ORDER BY source_key", (report_id,)).fetchall()
            normalized = interpretation_source_refs([text for _, text in refs])
            require(refs == list(normalized.items()), "Incremental report dependency identity mismatch")
            expected = sha_text(object_text({"batch_id": encoded(batch["id"]), "member_key": encoded(member), "body": body_text,
                "qualifications": qualifications, "source_refs": "[" + ",".join(normalized.values()) + "]"}))
            require(checksum == expected, "Incremental report integrity mismatch")
            body = json.loads(body_text)
            if slot != "overall":
                require(any(row[0] == member and row[4] == report_id for row in members), "Incremental member checkpoint mismatch")
                require(normalized == interpretation_source_refs(member_sources[member]), "Incremental member dependency union mismatch")
                if deterministic:
                    shape(body, ("method", "scope", "observations"))
                    require(body["method"] == method["id"] and body["scope"] == "incremental-session-fragment"
                            and isinstance(body["observations"], list) and len(body["observations"]) == len(member_sources[member]),
                            "Incremental member observation coverage mismatch")
                    for index, observation in enumerate(body["observations"]):
                        require(isinstance(observation, dict) and observation.get("source") == json.loads(member_sources[member][index])
                                and observation.get("origin") == {"batch_id": batch["id"], "member_key": member, "source_index": index},
                                "Incremental observation original binding mismatch")
                else:
                    shape(body, ("format", "checkpoint", "interpretation"))
                    require(body["format"] == "loom-incremental-interpretation-member/v1" and body["checkpoint"] == batch["id"],
                            "Interpretation member checkpoint binding mismatch")
                continue
            require(batch["report_id"] == report_id and body.get("subject") == {"subject_id": subject["subject_id"], "sha256": subject["sha256"]}
                    and body.get("through") == ranges["through"] and body.get("processing_complete") is True
                    and body.get("objective_success") == "not-assessed", "Incremental successful cursor binding mismatch")
            require(body.get("namespace_through") == namespace_through, "Incremental report namespace checkpoint mismatch")
            if deterministic:
                if subject.get("participation") is not None:
                    processed_participation = {**subject["participation"], "participants": [
                        {**item, "through": cursor["through"]} for item, cursor in zip(subject["participation"]["participants"], participant_through)]}
                    require(body.get("participation") == processed_participation and body.get("participant_from") == participant_from
                            and body.get("participant_through") == participant_through
                            and body.get("participant_private_reviews_excluded") == boundary["participant_private_reviews_excluded"],
                            "Engineering participant report checkpoint mismatch")
                else:
                    require(not any(key in body for key in ("participation", "participant_from", "participant_through", "participant_private_reviews_excluded")),
                            "Engineering participant report has no subject")
                require(body.get("format") == "loom-incremental-learning-report/v1" and body.get("from") == ranges["from"]
                        and body.get("observed") == ranges["observed"] and body.get("method") == method["id"]
                        and body.get("target") == subject["target"], "Invalid deterministic incremental report")
                if body.get("previous") is not None:
                    prior = body["previous"]
                    original = batches.get(prior["batch_id"])
                    old_report = db.execute("SELECT sha256 FROM learning_evaluation_reports WHERE id=?", (prior["report_id"],)).fetchone()
                    require(original is not None and original["owner_session"] == batch["owner_session"] and original["scope_key"] == batch["scope_key"]
                            and original["report_id"] == prior["report_id"] and old_report is not None and old_report[0] == prior["sha256"], "Invalid prior incremental report")
                require((body.get("previous") or {}).get("batch_id", "") == boundary["previous_checkpoint"],
                        "Incremental report omits its successful predecessor")
                require(all(body.get(key) == boundary[key] for key in ("new_sources", "excluded_sources", "examined_sources")),
                        "Incremental report coverage mismatch")
                retained = body.get("retained")
                shape(retained, ("concerns", "unfinished"))
                require(all(isinstance(retained[key], list) for key in retained)
                        and len(retained["concerns"]) + len(retained["unfinished"]) <= 4000, "Invalid retained incremental work")
                context_sources = []
                for item in retained["concerns"] + retained["unfinished"]:
                    require(isinstance(item, dict) and isinstance(item.get("origin"), dict) and isinstance(item.get("source"), dict),
                            "Invalid retained original attribution")
                    origin = item["origin"]
                    shape(origin, ("batch_id", "member_key", "source_index"))
                    original = batches.get(origin["batch_id"])
                    sources_row = db.execute("SELECT source_refs FROM learning_evaluation_members WHERE batch_id=? AND key=?",
                        (origin["batch_id"], origin["member_key"])).fetchone()
                    own_sources = json.loads(sources_row[0]) if sources_row else []
                    require(original is not None and original["owner_session"] == batch["owner_session"]
                            and original["scope_key"] == batch["scope_key"] and original["sequence"] <= batch["sequence"]
                            and integer(origin["source_index"], 31) and origin["source_index"] < len(own_sources)
                            and own_sources[origin["source_index"]] == item["source"], "Retained original member binding mismatch")
                    context_sources.append(object_text({key: encoded(value) for key, value in item["source"].items()}))
                require(normalized == interpretation_source_refs(frozen_sources + context_sources),
                        "Incremental report dependency union mismatch")
            else:
                require(body.get("format") == "loom-incremental-interpretation-checkpoint/v1" and body.get("kind") == boundary["kind"]
                        and body.get("source_batches") == sources and body.get("through_sequence") == boundary["through_sequence"]
                        and body.get("from_sequence") == boundary["from_sequence"]
                        and body.get("previous_interpretation") == json.loads(boundary["previous_interpretation"])
                        and all(body.get(key) == boundary[key] for key in ("new_sources", "earlier_context_sources")), "Invalid interpretation checkpoint report")
                require(normalized == interpretation_source_refs(frozen_sources), "Interpretation checkpoint dependency union mismatch")
                result = body.get("interpretation")
                for _, child, _, child_body, _, _ in reports:
                    if child is not None:
                        require(json.loads(child_body).get("interpretation") == result, "Interpretation member result binding mismatch")
                require((boundary["kind"] == "interpreted") == (result is not None), "Interpretation checkpoint has no S5 publication")
                if result is not None:
                    published = batches.get(result["batch_id"])
                    receipt = db.execute("SELECT sha256 FROM learning_evaluation_reports WHERE id=?", (result["report_id"],)).fetchone()
                    require(published is not None and published["scope_key"] == "evaluator-preparation/retrospective" and published["state"] == "complete"
                            and published["owner_session"] == batch["owner_session"] and result["batch_id"] == boundary["prepared_batch_id"]
                            and published["report_id"] == result["report_id"] and receipt is not None and receipt[0] == result["report_sha256"]
                            and result["sequence"] == boundary["through_sequence"] and result["frontier"] == ranges["through"], "Interpretation cursor advanced without its exact S5 publication")


def retrospective_integrity(db, ledger_store_id, subjects):
    """Validate populations and return their exact preparation projections."""
    maximum = 33554432
    identifier = lambda value: isinstance(value, str) and bool(re.fullmatch(
        r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", value))
    fingerprint = lambda value: isinstance(value, str) and bool(re.fullmatch(r"[a-f0-9]{64}", value))
    integer = lambda value: type(value) is int and 0 <= value <= 9007199254740991
    plain = lambda value, limit=8000: isinstance(value, str) and bool(value.strip()) and len(value) <= limit and not re.search(r"[\x00-\x1f]", value)
    populations = {}
    local_views = {"ledger-record": "record-full", "objective": "objective", "objective-link": "objective-link",
                   "review-request": "review-request", "review-relationship": "review-relationship"}
    rows = db.execute("SELECT id,owner_session,owner_agent,source_store_id,manifest_sha256,header_json,contributors_json,"
                      "contains_private_reviews,member_count,metadata_sha256,created_at FROM learning_retrospective_populations").fetchall()
    for population_id, owner, agent, namespace, manifest_sha, header_json, contributors_json, private_reviews, member_count, metadata_sha, created_at in rows:
        require(ledger_store_id is not None and namespace == ledger_store_id,
                "Retrospective source namespace does not match paired ledger")
        require(identifier(population_id) and identifier(owner) and identifier(namespace) and plain(agent, 200)
                and fingerprint(manifest_sha) and fingerprint(metadata_sha) and private_reviews in (0, 1)
                and type(member_count) is int and 0 <= member_count <= 20000,
                "Invalid retrospective population metadata")
        require(isinstance(created_at, str), "Invalid retrospective freeze timestamp")
        datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        header_values = raw_object(header_json)
        header = json.loads(header_json)
        shape(header, ("format", "source_store_id", "selection", "contributors", "objective", "coverage", "qualifications"))
        require(header["format"] in ("loom-retrospective-population/v1", "loom-retrospective-population/v2") and header["source_store_id"] == namespace,
                "Invalid retrospective population format or source namespace")
        subject_mode = header["format"] == "loom-retrospective-population/v2"
        require(subject_mode or member_count > 0, "Empty legacy retrospective population")
        contributors = json.loads(contributors_json)
        require(isinstance(contributors, list) and len(contributors) <= 2000 and all(identifier(item) for item in contributors)
                and len(set(contributors)) == len(contributors) and contributors == header["contributors"],
                "Invalid retrospective contributor population")
        for name in ("objective", "coverage"):
            require(isinstance(header[name], dict), "Invalid retrospective " + name)
        require(isinstance(header["qualifications"], list) and len(header["qualifications"]) <= 2000
                and all(plain(item) for item in header["qualifications"]), "Invalid retrospective qualifications")
        selected = header["selection"]
        shape(selected, ("mode", "question", "through", "owner_boundary", "owner_version", "exclusions")
              + (("target", "frontier", "cutoff", "subject_id", "subject_sha256") if subject_mode else ("objective_id",)),
              ("namespace_frontier", "participation") if subject_mode else ())
        require(selected["mode"] == ("explicit-subject" if subject_mode else "explicit-objective") and plain(selected["question"])
                and integer(selected["through"]) and fingerprint(selected["owner_version"]), "Invalid retrospective selection")
        if subject_mode:
            target, frontier = subject_target(selected["target"]), subject_frontier(selected["frontier"])
            if "participation" in selected:
                require(target["kind"] == "session", "Retrospective participant target mismatch")
                subject_participation(selected["participation"], namespace)
            if "namespace_frontier" in selected:
                namespace_frontier = subject_frontier(selected["namespace_frontier"])
                require(all(frontier[key] <= namespace_frontier[key] for key in frontier), "Retrospective selection exceeds namespace frontier")
                require(target["kind"] == "session" or all(namespace_frontier[key] == frontier[key] for key in ("ledger", "objectives", "objective_links")),
                        "Retrospective namespace domain mismatch")
            subject_cutoff(selected["cutoff"], frontier, target)
            require("namespace_frontier" not in selected or selected["cutoff"]["kind"] != "recorded-completion"
                    or selected["namespace_frontier"]["ledger"] == frontier["ledger"], "Retrospective namespace exceeds recorded completion")
            subject = subjects.get(selected["subject_id"])
            require(subject is not None and subject["sha256"] == selected["subject_sha256"] and subject["owner_session"] == owner
                    and subject["target"] == target and subject["through"] == frontier and subject["cutoff"] == selected["cutoff"]
                    and subject.get("namespace_frontier") == selected.get("namespace_frontier")
                    and subject.get("participation") == selected.get("participation")
                    and subject["question"] == selected["question"], "Retrospective subject boundary mismatch")
        else:
            require(identifier(selected["objective_id"]), "Invalid retrospective objective")
            target = {"kind": "objective", "id": selected["objective_id"]}
        boundary = selected["owner_boundary"]
        shape(boundary, ("objective_links", "review_requests", "review_relationships"))
        require((boundary["objective_links"] is None or integer(boundary["objective_links"]))
                and integer(boundary["review_requests"]) and integer(boundary["review_relationships"]),
                "Invalid retrospective selection boundary")
        if subject_mode:
            require(frontier["ledger"] == selected["through"] and frontier["objective_links"] == boundary["objective_links"]
                    and all(boundary[key] <= frontier[key] for key in ("review_requests", "review_relationships")),
                    "Retrospective owner frontier mismatch")
        exclusions = selected["exclusions"]
        require(isinstance(exclusions, list) and len(exclusions) <= 20000, "Invalid retrospective exclusions")
        excluded_ids = set()
        for exclusion in exclusions:
            shape(exclusion, ("record_id", "reason"))
            require(identifier(exclusion["record_id"]) and plain(exclusion["reason"]) and exclusion["record_id"] not in excluded_ids,
                    "Invalid retrospective exclusion")
            excluded_ids.add(exclusion["record_id"])
        members = db.execute("SELECT key,ordinal,data_json FROM learning_retrospective_members WHERE population_id=? ORDER BY ordinal",
                             (population_id,)).fetchall()
        require(len(members) == member_count, "Incomplete retrospective frozen membership")
        size, observed_private, seen, encoded_members = len(header_json), False, set(), []
        preparation_members, manifest_members = [], {}
        for ordinal, (key, actual_ordinal, data_json) in enumerate(members, 1):
            require(actual_ordinal == ordinal and isinstance(data_json, str), "Incomplete retrospective frozen ordinals")
            size += len(data_json)
            require(size <= maximum, "Oversized retrospective frozen membership")
            member_values = raw_object(data_json)
            member = json.loads(data_json)
            shape(member, ("key", "source_store_id", "source", "permitted_view", "availability", "basis", "historical_scope", "qualifications"))
            source = member["source"]
            shape(source, ("kind", "id", "required"), ("session_id", "message_id", "revision", "sha256"))
            require(plain(source["kind"], 100) and plain(source["id"], 1000) and type(source["required"]) is bool
                    and identifier(member["source_store_id"]) and plain(member["permitted_view"], 120)
                    and member["availability"] in ("available", "missing", "unresolved", "unsupported"), "Invalid retrospective member source")
            if "session_id" in source:
                require(identifier(source["session_id"]) and source["session_id"] in contributors, "Missing retrospective source contributor")
            if source["kind"] == "native-call" or "message_id" in source:
                require(source["kind"] == "native-call" and "session_id" in source and identifier(source.get("message_id")),
                        "Invalid retrospective native-call message identity")
            if "revision" in source:
                require(plain(source["revision"], 200), "Invalid retrospective source version")
            if "sha256" in source:
                require(fingerprint(source["sha256"]), "Invalid retrospective source hash")
            if source["kind"] in local_views:
                require(member["source_store_id"] == namespace and member["permitted_view"] == local_views[source["kind"]],
                        "Invalid retrospective local source owner/view")
            if member["availability"] == "available":
                require("revision" in source and "sha256" in source and (source["kind"] not in local_views or "session_id" in source),
                        "Available retrospective source lacks exact version")
            source_values = raw_object(member_values["source"])
            del source_values["required"]
            key_input = object_text({"source_store_id": member_values["source_store_id"], "source": object_text(source_values),
                                     "permitted_view": member_values["permitted_view"]})
            require(key == member["key"] == "source-" + sha_text(key_input) and key not in seen, "Invalid retrospective source identity")
            seen.add(key)
            require(isinstance(member["basis"], list) and len(member["basis"]) <= 2000 and all(isinstance(item, dict) for item in member["basis"])
                    and (member["historical_scope"] is None or isinstance(member["historical_scope"], dict))
                    and isinstance(member["qualifications"], list) and len(member["qualifications"]) <= 2000
                    and all(plain(item) for item in member["qualifications"]), "Invalid retrospective member basis")
            observed_private = observed_private or source["kind"] in ("review-request", "review-relationship")
            encoded_members.append(data_json)
            preparation_members.append((key, "[" + member_values["source"] + "]"))
            manifest_members[key] = member
        require([key for key, _, _ in members] == sorted(seen), "Noncanonical retrospective source order")
        require(observed_private == bool(private_reviews), "Retrospective private-source metadata mismatch")
        manifest_text = object_text({**header_values, "members": "[" + ",".join(encoded_members) + "]"})
        require(sha_text(manifest_text) == manifest_sha, "Retrospective population digest mismatch")
        identity_text = object_text({"format": encoded("loom-retrospective-identity/v1"), "owner_session": encoded(owner),
                                     "source_store_id": encoded(namespace), "manifest_sha256": encoded(manifest_sha)})
        require(population_id == "retrospective-" + sha_text(identity_text), "Retrospective population identity mismatch")
        metadata_text = object_text({"population_id": encoded(population_id), "manifest_sha256": encoded(manifest_sha),
                                     "source_store_id": encoded(namespace), "owner_session": encoded(owner), "contributors": contributors_json,
                                     "contains_private_reviews": encoded(bool(private_reviews)), "member_count": encoded(member_count),
                                     "frozen_by": object_text({"session_id": encoded(owner), "agent": encoded(agent)}), "created_at": encoded(created_at)})
        require(sha_text(metadata_text) == metadata_sha, "Retrospective metadata digest mismatch")
        populations[population_id] = {"owner": owner, "namespace": namespace, "manifest_sha256": manifest_sha,
                                      "members": preparation_members, "manifest_members": manifest_members,
                                      "format": header["format"], "target": target, "selection": selected}
    return populations


def retrospective_preparation_integrity(db, populations, has_evaluator):
    """Close JSON references that SQLite foreign keys cannot enforce.

    A batch can commit before its request mapping. A mapping can commit before
    the ledger's review/issue writes. Both are replayable; neither permits a
    missing or substituted frozen population. This checks descriptors only,
    without fetching originals or asserting current source authorization.
    """
    scope = "evaluator-preparation/retrospective"
    fields = ("id", "identity", "owner_session", "scope_key", "source_store_id",
              "boundary_json", "method_json", "membership_sha256", "blocked_reason")
    batches, prepared = {}, {}
    for row in db.execute("SELECT " + ",".join(fields) + " FROM learning_evaluation_batches"):
        batch = dict(zip(fields, row))
        boundary = json.loads(batch["boundary_json"])
        # A changed scope must not hide a retained retrospective boundary.
        if batch["scope_key"] == scope or (isinstance(boundary, dict) and
                {"retrospective_population", "retrospective_manifest"} & set(boundary)):
            require(batch["scope_key"] == scope, "Retrospective preparation scope mismatch")
            batches[batch["id"]] = batch

    requests = {}
    if has_evaluator:
        fields = ("batch_id", "slot", "method_id", "request_id", "data_json", "sha256")
        for row in db.execute("SELECT " + ",".join(fields) + " FROM learning_evaluator_requests"):
            record = dict(zip(fields, row))
            envelope = json.loads(record["data_json"])
            data = envelope.get("data") if isinstance(envelope, dict) else None
            source = data.get("source") if isinstance(data, dict) else None
            marked = isinstance(data, dict) and (data.get("format") == "loom-evaluation-request/v2"
                or data.get("source_scope") == "frozen-retrospective-population"
                or isinstance(source, dict) and (source.get("kind") == "retrospective-population"
                    or source.get("format") in ("loom-retrospective-population/v1", "loom-retrospective-population/v2")))
            if record["batch_id"] not in batches and not marked:
                continue  # Existing v1 preparation semantics are unchanged.
            require(record["batch_id"] in batches, "Retrospective request has no matching preparation batch")
            require(record["slot"] == "overall" and record["batch_id"] not in requests,
                    "Invalid retrospective preparation request slot")
            requests[record["batch_id"]] = record

    for batch_id, batch in batches.items():
        boundary_values = raw_object(batch["boundary_json"])
        boundary = json.loads(batch["boundary_json"])
        shape(boundary, ("retrospective_population", "retrospective_manifest", "preparation_budget_policy"))
        population_id = boundary["retrospective_population"]
        require(isinstance(population_id, str) and population_id in populations,
                "Missing retrospective population for preparation")
        population = populations[population_id]
        require(boundary["retrospective_manifest"] == population["manifest_sha256"]
                and batch["owner_session"] == population["owner"]
                and batch["source_store_id"] == population["namespace"],
                "Retrospective preparation population binding mismatch")
        require(isinstance(boundary["preparation_budget_policy"], str)
                and re.fullmatch(r"[a-f0-9]{64}", boundary["preparation_budget_policy"]),
                "Invalid retrospective preparation budget binding")
        member_kind = "session" if population["target"]["kind"] != "objective" else "objective"
        expected_rows = [(key, ordinal, member_kind, refs) for ordinal, (key, refs)
                         in enumerate(population["members"], 1)]
        actual_rows = db.execute("SELECT key,ordinal,kind,source_refs FROM learning_evaluation_members "
                                 "WHERE batch_id=? ORDER BY ordinal", (batch_id,)).fetchall()
        require(actual_rows == expected_rows, "Incomplete or substituted retrospective preparation membership")
        members_text = "[" + ",".join(object_text({"key": encoded(key), "kind": encoded(kind), "source_refs": refs})
                                      for key, _, kind, refs in expected_rows) + "]"
        membership_sha = sha_text(members_text)
        require(batch["membership_sha256"] == membership_sha, "Retrospective preparation membership digest mismatch")
        method_values = raw_object(batch["method_json"])
        method = json.loads(batch["method_json"])
        shape(method, ("id", "instruction_sha256"))
        identity = sha_text(object_text({"owner": encoded(population["owner"]), "scope": encoded(scope),
            "namespace": encoded(population["namespace"]), "boundary": object_text(boundary_values),
            "method": object_text(method_values), "membership": encoded(membership_sha)}))
        require(batch["identity"] == identity and batch_id == "eval-preparation-" + identity,
                "Retrospective preparation identity mismatch")
        record = requests.get(batch_id)
        if record is None:
            require(batch["blocked_reason"] not in ("evaluator-request-mapped", "evaluator-dispatch-unavailable"),
                    "Missing retrospective preparation request mapping; restore required")
            continue

        envelope_values = raw_object(record["data_json"])
        envelope = json.loads(record["data_json"])
        shape(envelope, ("requester", "data"))
        requester = envelope["requester"]
        shape(requester, ("session_id", "agent"))
        require(requester["session_id"] == population["owner"]
                and sha_text(record["data_json"]) == record["sha256"],
                "Retrospective preparation requester or envelope mismatch")
        data_values = raw_object(envelope_values["data"])
        data = envelope["data"]
        shape(data, ("format", "request_id", "review_request_id", "batch_id", "slot", "source_store_id",
                     "manifest_sha256", "method", "target_agent", "source_policy", "route_policy", "budget_policy",
                     "source_scope", "originating_request_independence", "method_binding", "original_review_requests",
                     "review_request", "source"))
        source_text = object_text({"kind": encoded("retrospective-population"),
            "format": encoded(population["format"]), "population_id": encoded(population_id),
            "manifest_sha256": encoded(population["manifest_sha256"])})
        require(data["format"] == "loom-evaluation-request/v2" and data_values["source"] == source_text
                and data["source_scope"] == "frozen-retrospective-population"
                and data["source_store_id"] == population["namespace"] and data["batch_id"] == batch_id,
                "Retrospective request population binding mismatch")
        require(sha_text(data_values["budget_policy"]) == boundary["preparation_budget_policy"]
                and data_values["method"] == batch["method_json"] and record["method_id"] == method["id"],
                "Retrospective preparation method or budget binding mismatch")
        request_id = "evaluator-" + sha_text(object_text({"format": encoded("loom-evaluation-request-key/v1"),
            "batch_id": encoded(batch_id), "source_store_id": encoded(population["namespace"]),
            "method": batch["method_json"], "slot": encoded("overall")}))
        require(record["request_id"] == data["request_id"] == data["review_request_id"] == request_id
                and data["slot"] == "overall", "Retrospective preparation request identity mismatch")
        counts = {"objective_count": "1"}
        if population["format"] == "loom-retrospective-population/v2":
            counts = {"objective_count": "1" if population["target"]["kind"] == "objective" else "null",
                      "target": object_text({key: encoded(value) for key, value in population["target"].items()}), "target_count": "1"}
        manifest_text = object_text({"format": encoded("loom-evaluation-manifest/v2"), "batch_id": encoded(batch_id),
            "source": source_text, "source_store_id": encoded(population["namespace"]), "boundary": batch["boundary_json"],
            "method": batch["method_json"], "membership_sha256": encoded(membership_sha),
            "member_count": encoded(len(expected_rows)), "member_count_unit": encoded("deduplicated-evidence-sources"),
            **counts, "members": members_text})
        require(data["manifest_sha256"] == sha_text(manifest_text),
                "Retrospective preparation manifest digest mismatch")
        # The ledger review/issue may not exist yet, but the retained canonical
        # request must still point to this exact preparation manifest.
        review = data["review_request"]
        locator = "loom-evaluation://" + population["namespace"] + "/" + batch_id + "/manifest"
        require(isinstance(review, dict) and review.get("request_id") == request_id
                and review.get("requester") == requester and isinstance(review.get("members"), list)
                and len(review["members"]) == 1 and isinstance(review["members"][0], dict),
                "Retrospective preparation review binding mismatch")
        member = review["members"][0]
        require(member.get("member_id") == "evaluation-manifest" and member.get("membership_source_refs") == [locator]
                and member.get("artifact_refs") == [{"locator": locator,
                    "version": {"kind": "sha256", "value": data["manifest_sha256"]},
                    "content_ref": "loom_insights:evaluation-preparation-members:" + batch_id}],
                "Retrospective preparation review manifest mismatch")
        prepared[batch_id] = {"batch": batch, "request": data, "values": data_values, "population": population,
                              "boundary": boundary_values, "membership_sha256": membership_sha}
    return prepared


def retrospective_execution_integrity(db, prepared, issues):
    """Bind v2 execution mirrors to the already-validated frozen preparation.

    Admission before the claim, or before its first receipt, is a valid crash
    point. Neither this descriptor check nor paired backup grants current source
    access or replaces the authority's restore-independent effect inventory.
    Existing v1 mirror validation remains unchanged.
    """
    fields = ("batch_id", "request_id", "attempt_id", "authority_id", "reservation_id",
              "semantic_key", "data_json", "sha256")
    for row in db.execute("SELECT " + ",".join(fields) + " FROM learning_execution_admissions"):
        record = dict(zip(fields, row))
        admission = json.loads(record["data_json"])
        grant = admission.get("grant") if isinstance(admission, dict) else None
        subject = grant.get("subject") if isinstance(grant, dict) else None
        if record["batch_id"] not in prepared and not (isinstance(subject, dict) and "source" in subject):
            continue
        require(record["batch_id"] in prepared, "Retrospective execution has no matching preparation")
        retained = prepared[record["batch_id"]]
        batch, request, values = retained["batch"], retained["request"], retained["values"]
        shape(admission, ("format", "grant", "reservation_id", "pool_id", "authority_epoch"))
        shape(grant, ("authority_id", "grant_id", "expires_at", "subject", "method", "recipient", "account",
                      "source_authority_ref", "account_authority_ref", "budget_authority_ref", "limits"))
        shape(subject, ("source_store_id", "owner_session", "batch_id", "request_id", "attempt_id",
                        "manifest_sha256", "semantic_key", "source"))
        admission_values = raw_object(record["data_json"])
        grant_values = raw_object(admission_values["grant"])
        subject_values = raw_object(grant_values["subject"])
        require(admission["format"] == "loom-evaluation-admission/v1"
                and sha_text(record["data_json"]) == record["sha256"], "Retrospective execution admission digest mismatch")
        require(subject_values["source"] == values["source"]
                and subject["source_store_id"] == request["source_store_id"]
                and subject["owner_session"] == batch["owner_session"]
                and subject["batch_id"] == batch["id"]
                and subject["request_id"] == request["request_id"]
                and subject["manifest_sha256"] == request["manifest_sha256"],
                "Retrospective execution population/request binding mismatch")
        require(record["request_id"] == subject["request_id"] and record["attempt_id"] == subject["attempt_id"]
                and record["authority_id"] == grant["authority_id"]
                and record["reservation_id"] == admission["reservation_id"]
                and record["semantic_key"] == subject["semantic_key"],
                "Retrospective execution row binding mismatch")
        key = object_text({"kind": encoded("initial"), "request_id": values["request_id"]})
        initial = [item for item in issues.get(request["request_id"], []) if item["intent_key"] == key]
        require(len(initial) == 1 and initial[0]["attempt_id"] == subject["attempt_id"]
                and initial[0]["intent_data"] == object_text({"intent": key})
                and initial[0]["requester_session"] == batch["owner_session"]
                and initial[0]["request_json"] == values["review_request"],
                "Retrospective execution canonical initial issue mismatch")
        boundary = {key: value for key, value in retained["boundary"].items()
                    if key not in ("preparation_source_batch", "preparation_budget_policy")}
        enrollment = object_text({"format": encoded("loom-evaluation-enrollment-key/v2"),
            "request_format": encoded("loom-evaluation-request/v2"), "source": values["source"],
            "source_store_id": values["source_store_id"], "owner_session": encoded(batch["owner_session"]),
            "slot": encoded("overall"), "boundary": object_text(boundary),
            "membership_sha256": encoded(retained["membership_sha256"]), "method": values["method"],
            "source_policy": values["source_policy"], "route_policy": values["route_policy"],
            "budget_policy": values["budget_policy"]})
        require(subject["semantic_key"] == sha_text(enrollment), "Retrospective execution semantic enrollment mismatch")
        method = db.execute("SELECT manifest_json,manifest_sha256,instruction_sha256 FROM learning_evaluator_methods WHERE id=?",
                            (request["method"]["id"],)).fetchone()
        require(method is not None and grant_values["method"] == method[0]
                and sha_text(method[0]) == method[1] and request["method"]["id"] == "evaluator/v1/" + method[1]
                and request["method"]["instruction_sha256"] == method[2],
                "Retrospective execution effective method mismatch")
        # Bind every retained outcome to this exact admission and recipient.
        # Missing receipts alone remain valid: admission commits before claim.
        for sequence, authority, receipt_id, text, fingerprint in db.execute(
                "SELECT sequence,authority_id,receipt_id,data_json,sha256 FROM learning_execution_receipts "
                "WHERE batch_id=? ORDER BY sequence", (batch["id"],)):
            receipt = json.loads(text)
            shape(receipt, ("format", "authority_id", "receipt_id", "sequence", "admission_sha256",
                            "reservation_id", "execution", "budget", "fenced", "usage", "result"))
            raw_object(text)
            require(sha_text(text) == fingerprint and receipt["format"] == "loom-evaluation-execution-receipt/v1"
                    and receipt["admission_sha256"] == record["sha256"]
                    and receipt["reservation_id"] == admission["reservation_id"]
                    and receipt["authority_id"] == authority == grant["authority_id"]
                    and receipt["receipt_id"] == receipt_id and receipt["sequence"] == sequence,
                    "Retrospective execution receipt binding mismatch")
            if receipt["result"] is not None:
                shape(receipt["result"], ("host_id", "session_id", "input_id", "result_id", "sha256"))
                require(receipt["result"]["host_id"] == grant["recipient"]["host_id"]
                        and receipt["result"]["session_id"] == grant["recipient"]["session_id"],
                        "Retrospective execution result recipient mismatch")


def interpretation_source_refs(values):
    """The existing EvaluationStore source identity, including required union."""
    found = {}
    for text in values:
        fields = raw_object(text)
        value = json.loads(text)
        shape(value, ("kind", "id", "required"), ("session_id", "message_id", "revision", "sha256"))
        require(type(value["required"]) is bool, "Invalid interpretation source requirement")
        identity = {key: item for key, item in fields.items() if key != "required"}
        key = sha_text(object_text(identity))
        previous = found.get(key)
        required = value["required"] or previous is not None and json.loads(previous)["required"]
        found[key] = object_text({**identity, "required": encoded(required)})
    return dict(sorted(found.items()))


def interpretation_json_equal(left, right):
    """Match JSON values without Python's bool/int equality coercion.

    JavaScript has one JSON number type, so 0 and 0.0 describe the same value.
    Booleans remain a different type at every nested object/array boundary.
    """
    if type(left) is dict:
        return type(right) is dict and left.keys() == right.keys() and all(
            interpretation_json_equal(value, right[key]) for key, value in left.items())
    if type(left) is list:
        return type(right) is list and len(left) == len(right) and all(
            interpretation_json_equal(a, b) for a, b in zip(left, right))
    if type(left) in (int, float):
        return type(right) in (int, float) and left == right
    return type(left) is type(right) and left == right


def interpretation_content(value, members, retrieved, context_retrieved=()):
    """Check the versioned result's retained referential/coverage contract.

    These are descriptor checks, not an entailment review or a claim of live
    source authorization. Original native result bytes are checked separately.
    """
    identifier = lambda item: isinstance(item, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", item)
    fingerprint = lambda item: isinstance(item, str) and re.fullmatch(r"[a-f0-9]{64}", item)

    def items(value, limit=20000):
        require(isinstance(value, list) and len(value) <= limit, "Invalid interpretation collection")
        return value

    def narrative(value):
        require(isinstance(value, str) and value.strip() and len(value.encode("utf-16-le", "surrogatepass")) <= 32000
                and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", value), "Invalid interpretation narrative")

    def narratives(value):
        for item in items(value, 200):
            narrative(item)

    def scoped(value, allow_empty=False):
        scope = items(value)
        require((allow_empty or scope) and all(isinstance(key, str) and key in members for key in scope)
                and len(set(scope)) == len(scope), "Interpretation member scope mismatch")
        return scope

    shape(value, ("format", "covered_members", "conclusion", "trajectory", "claims", "review_coverage",
                  "gaps", "qualifications", "prior_interpretations"))
    require(value["format"] == "loom-evaluator-interpretation/v1", "Unsupported interpretation format")
    require(set(scoped(value["covered_members"])) == set(members), "Incomplete interpretation coverage")
    receipt_keys, retrieved_keys = set(), set()
    for receipt in items(retrieved, 100000):
        shape(receipt, ("member_key", "source_index", "receipt_id", "boundary", "source_sha256"))
        key = receipt["member_key"]
        require(isinstance(key, str) and key in members and type(receipt["source_index"]) is int
                and receipt["source_index"] == 0 and identifier(receipt["receipt_id"])
                and receipt["boundary"] in ("native-tool-result", "provider-input"), "Invalid interpretation retrieval receipt")
        member = members[key]
        require(member["availability"] == "available" and member["source"].get("revision")
                and member["source"].get("sha256") == receipt["source_sha256"], "Interpretation retrieval source mismatch")
        identity = (key, receipt["receipt_id"], receipt["boundary"])
        require(identity not in receipt_keys, "Duplicate interpretation retrieval receipt")
        receipt_keys.add(identity)
        retrieved_keys.add(key)

    context_keys, prior_originals = set(), set()
    for receipt in items(list(context_retrieved), 100000):
        require(isinstance(receipt, dict) and receipt.get("kind") in ("prior-interpretation", "prior-original"), "Invalid context receipt kind")
        original = receipt["kind"] == "prior-original"
        shape(receipt, ("kind", "report_id", "report_sha256", "receipt_id", "boundary")
              + (("member_key", "source_index", "source_sha256") if original else ()))
        require(identifier(receipt["report_id"]) and fingerprint(receipt["report_sha256"]) and identifier(receipt["receipt_id"])
                and receipt["boundary"] in ("native-tool-result", "provider-input"), "Invalid context receipt identity")
        key = (receipt["kind"], receipt["report_id"], receipt.get("member_key"), receipt["receipt_id"], receipt["boundary"])
        require(key not in context_keys, "Duplicate context retrieval receipt")
        context_keys.add(key)
        if original:
            require(isinstance(receipt["member_key"], str) and 0 < len(receipt["member_key"]) <= 200
                    and type(receipt["source_index"]) is int and receipt["source_index"] == 0
                    and fingerprint(receipt["source_sha256"]), "Invalid prior original receipt")
            prior_originals.add((receipt["report_id"], receipt["report_sha256"], receipt["member_key"]))

    def citations(value, scope):
        seen = set()
        for ref in items(value):
            if isinstance(ref, dict) and ref.get("kind") == "prior-original":
                shape(ref, ("kind", "report_id", "report_sha256", "member_key", "source_index"))
                key = (ref["report_id"], ref["report_sha256"], ref["member_key"])
                require(key in prior_originals and key not in seen and type(ref["source_index"]) is int and ref["source_index"] == 0,
                        "Prior original citation lacks trusted retrieval")
                seen.add(key)
                continue
            shape(ref, ("member_key", "source_index"))
            key = ref["member_key"]
            require(isinstance(key, str) and key in scope and key in retrieved_keys and key not in seen
                    and type(ref["source_index"]) is int and ref["source_index"] == 0,
                    "Interpretation citation lacks retrieved scoped evidence")
            seen.add(key)
        return seen

    conclusion = value["conclusion"]
    shape(conclusion, ("kind", "statement", "limitations"))
    require(conclusion["kind"] in ("recommendations", "no-change", "insufficient-evidence"), "Unsupported interpretation conclusion")
    narrative(conclusion["statement"])
    narratives(conclusion["limitations"])
    for collection, id_field, fields in (("trajectory", "event_id", ("statement",)),
                                          ("review_coverage", "review_id", ("requested", "covered"))):
        seen = set()
        for entry in items(value[collection]):
            shape(entry, (id_field, *fields, "members", "supporting", "limitations"))
            require(identifier(entry[id_field]) and entry[id_field] not in seen, "Duplicate or invalid interpretation item identity")
            seen.add(entry[id_field])
            for field in fields:
                (narrative if field == "statement" else narratives)(entry[field])
            require(citations(entry["supporting"], scoped(entry["members"], True)), "Unsupported interpretation trajectory or review coverage")
            narratives(entry["limitations"])
    claim_ids, recommendations, supported, prior_recommendations = set(), 0, False, []
    for claim in items(value["claims"]):
        shape(claim, ("claim_id", "kind", "category", "basis", "statement", "members", "supporting", "contradicting",
                      "limitations", "applicability", "recommendation"))
        require(identifier(claim["claim_id"]) and claim["claim_id"] not in claim_ids, "Duplicate or invalid interpretation claim identity")
        claim_ids.add(claim["claim_id"])
        require(claim["kind"] in ("observed", "authored", "interpretation", "verification", "recommendation")
                and claim["category"] in ("finding", "successful-practice", "avoidable-failure", "necessary-exploration", "recovery")
                and claim["basis"] in ("supported", "hypothesis"), "Unsupported interpretation claim")
        narrative(claim["statement"])
        scope = scoped(claim["members"], True)
        supports, contradicts = citations(claim["supporting"], scope), citations(claim["contradicting"], scope)
        require(scope or any(isinstance(ref, tuple) for ref in supports | contradicts), "Interpretation claim has no current or retrieved prior scope")
        narratives(claim["limitations"])
        narratives(claim["applicability"])
        require((claim["basis"] != "supported" or supports)
                and (claim["basis"] != "hypothesis" or claim["kind"] in ("interpretation", "recommendation") and claim["limitations"])
                and (not contradicts or claim["limitations"]), "Unsupported or unqualified interpretation claim")
        supported = supported or claim["basis"] == "supported"
        proposal = claim["recommendation"]
        if claim["kind"] != "recommendation":
            require(proposal is None, "Unexpected interpretation recommendation")
            continue
        recommendations += 1
        shape(proposal, ("target", "mechanism", "risks", "validation", "prior_recommendations"))
        narrative(proposal["target"])
        narrative(proposal["mechanism"])
        narratives(proposal["risks"])
        narratives(proposal["validation"])
        require(claim["applicability"] and proposal["risks"] and proposal["validation"], "Incomplete interpretation recommendation")
        seen = set()
        for prior in items(proposal["prior_recommendations"], 32):
            shape(prior, ("report_id", "report_sha256", "claim_id"))
            require(identifier(prior["report_id"]) and fingerprint(prior["report_sha256"]) and identifier(prior["claim_id"]),
                    "Invalid prior interpretation recommendation")
            key = (prior["report_id"], prior["claim_id"])
            require(key not in seen, "Duplicate prior interpretation recommendation")
            seen.add(key)
            prior_recommendations.append(prior)
    gaps = set()
    for gap in items(value["gaps"]):
        shape(gap, ("member_key", "kind", "reason"))
        key = gap["member_key"]
        require(isinstance(key, str) and key in members and gap["kind"] in ("unavailable", "not-retrieved", "coverage"),
                "Invalid interpretation source gap")
        narrative(gap["reason"])
        identity = (key, gap["kind"])
        require(identity not in gaps and (gap["kind"] != "unavailable" or members[key]["availability"] != "available")
                and (gap["kind"] != "not-retrieved" or members[key]["availability"] == "available" and key not in retrieved_keys),
                "Interpretation gap contradicts frozen source availability or retrieval")
        gaps.add(identity)
    for key, member in members.items():
        required = "unavailable" if member["availability"] != "available" else "not-retrieved" if key not in retrieved_keys else None
        require(required is None or (key, required) in gaps, "Interpretation omits a source coverage gap")
    qualifications = value["qualifications"]
    shape(qualifications, ("chronology", "independence"))
    narratives(qualifications["chronology"])
    require(qualifications["independence"] == "unknown", "Unsupported interpretation independence assertion")
    priors = {}
    for prior in items(value["prior_interpretations"], 32):
        shape(prior, ("report_id", "report_sha256", "relation", "reason"))
        require(identifier(prior["report_id"]) and fingerprint(prior["report_sha256"])
                and prior["relation"] in ("supersedes", "contests", "context") and prior["report_id"] not in priors,
                "Invalid prior interpretation identity")
        narrative(prior["reason"])
        priors[prior["report_id"]] = prior["report_sha256"]
    require(all(priors.get(prior["report_id"]) == prior["report_sha256"] for prior in prior_recommendations),
            "Prior recommendation lacks attributable prior interpretation")
    require(all(priors.get(receipt["report_id"]) == receipt["report_sha256"] for receipt in context_retrieved),
            "Delivered context lacks explicit prior interpretation dependency")
    require((conclusion["kind"] == "recommendations") == bool(recommendations)
            and (conclusion["kind"] != "no-change" or supported or value["trajectory"] or value["review_coverage"])
            and (conclusion["kind"] != "insufficient-evidence" or conclusion["limitations"] or value["gaps"]),
            "Interpretation conclusion lacks consistent evidence coverage")
    return priors, prior_recommendations


def retrospective_interpretation_integrity(db, prepared, has_execution):
    """Validate atomic S5 publications without granting live source access.

    Native result bytes remain in the existing report, not an import channel or
    evidence store. Their hash closes the result-to-interpretation link even if
    the outer backup/report checksums were recomputed after a substitution.
    Internal checkpoints retain their own frozen source and the exact parent
    report ID/checksum. They inherit the authenticated parent's full dependency
    union; they are not independently readable interpretation content.
    """
    qualification = ["Machine-validated publication; reasoning quality and review independence are not established."]
    fields = ("id", "batch_id", "member_key", "slot", "body_json", "qualifications_json", "sha256")
    reports, by_batch = {}, {}
    for row in db.execute("SELECT " + ",".join(fields) + " FROM learning_evaluation_reports"):
        record = dict(zip(fields, row))
        marked = isinstance(record["id"], str) and record["id"].startswith("interpretation-")
        if not marked and isinstance(record["body_json"], str):
            try:
                body = json.loads(record["body_json"])
                marker = body.get("format") if isinstance(body, dict) else None
                marked = isinstance(marker, str) and marker.startswith(("loom-evaluator-publication/", "loom-evaluator-member/"))
            except ValueError:
                pass  # Legacy report decoding is unchanged by this extension.
        if record["batch_id"] not in prepared and not marked:
            continue  # Existing Stage 3 reports remain unchanged.
        require(record["batch_id"] in prepared, "Interpretation has no frozen preparation mapping")
        require(record["id"] not in reports, "Duplicate interpretation report identity")
        reports[record["id"]] = record
        by_batch.setdefault(record["batch_id"], []).append(record)

    publications = {}
    for batch_id, state, report_id in db.execute("SELECT id,state,report_id FROM learning_evaluation_batches "
            "WHERE scope_key='evaluator-preparation/retrospective'"):
        records = by_batch.get(batch_id, [])
        member_rows = db.execute("SELECT key,report_id FROM learning_evaluation_members WHERE batch_id=? ORDER BY ordinal", (batch_id,)).fetchall()
        if not records and report_id is None and not any(row[1] is not None for row in member_rows):
            require(state != "complete", "Completed interpretation lacks durable publication")
            continue
        require(has_execution and batch_id in prepared, "Interpretation lacks execution authority binding")
        require(state == "complete" and report_id is not None and all(row[1] is not None for row in member_rows)
                and len(records) == len(member_rows) + 1, "Incomplete interpretation publication/checkpoints")
        overall = reports.get(report_id)
        require(overall is not None and overall["batch_id"] == batch_id and overall["slot"] == "overall"
                and overall["member_key"] is None, "Interpretation overall report slot mismatch")
        values = raw_object(overall["body_json"])
        body = json.loads(overall["body_json"])
        shape(body, ("format", "binding", "original_result_text", "retrieved", "interpretation"), ("context_retrieved",))
        require(body["format"] == "loom-evaluator-publication/v1", "Unsupported interpretation publication format")
        binding_values = raw_object(values["binding"])
        binding = body["binding"]
        shape(binding, ("subject", "admission_sha256", "method_sha256", "result"))
        admissions = db.execute("SELECT data_json,sha256 FROM learning_execution_admissions WHERE batch_id=?", (batch_id,)).fetchall()
        require(len(admissions) == 1, "Interpretation lacks exact execution admission")
        admission_json, admission_sha = admissions[0]
        admission_values = raw_object(admission_json)
        grant_values = raw_object(admission_values["grant"])
        require(binding["admission_sha256"] == admission_sha == sha_text(admission_json)
                and binding_values["subject"] == grant_values["subject"]
                and binding["method_sha256"] == sha_text(grant_values["method"]),
                "Interpretation execution subject/method/admission mismatch")
        receipt = db.execute("SELECT data_json FROM learning_execution_receipts WHERE batch_id=? ORDER BY sequence DESC LIMIT 1", (batch_id,)).fetchone()
        require(receipt is not None, "Interpretation lacks original execution result")
        receipt_value = json.loads(receipt[0])
        require(receipt_value["execution"] == "completed" and receipt_value["budget"] == "settled"
                and receipt_value["fenced"] is True and receipt_value["usage"] is not None and receipt_value["result"] is not None
                and raw_object(receipt[0])["result"] == binding_values["result"], "Interpretation original execution result mismatch")
        require(type(receipt_value.get("sequence")) is int and 1 <= receipt_value["sequence"] <= 9007199254740991,
                "Invalid interpretation execution sequence")
        usage, limits = receipt_value["usage"], json.loads(grant_values["limits"])
        resource_fields = {"requests", "input_tokens", "output_tokens"}
        for quantities, minimum in ((usage, 0), (limits, 1)):
            require(type(quantities) is dict and set(quantities) == resource_fields
                    and all(type(value) is int and minimum <= value <= 9007199254740991 for value in quantities.values()),
                    "Invalid interpretation execution resources")
        require(all(usage[field] <= limits[field] for field in resource_fields),
                "Interpretation execution usage exceeds admission limits")
        require(isinstance(body["original_result_text"], str) and sha_text(body["original_result_text"]) == binding["result"]["sha256"],
                "Interpretation original result bytes mismatch")
        require(interpretation_json_equal(json.loads(body["original_result_text"]), body["interpretation"]),
                "Interpretation differs from original execution result")
        expected_id = "interpretation-" + sha_text(object_text({"format": encoded("loom-evaluator-report-id/v1"),
            "admission_sha256": binding_values["admission_sha256"], "result": binding_values["result"]}))
        require(report_id == expected_id, "Interpretation durable report identity mismatch")
        retained = prepared[batch_id]
        priors, recommendations = interpretation_content(body["interpretation"], retained["population"]["manifest_members"], body["retrieved"], body.get("context_retrieved", []))
        for record in records:
            dependencies = db.execute("SELECT source_key,source_ref FROM learning_evaluation_dependencies WHERE report_id=? ORDER BY source_key", (record["id"],)).fetchall()
            refs = interpretation_source_refs([ref for _, ref in dependencies])
            require(dependencies == list(refs.items()), "Interpretation dependency identity mismatch")
            require(json.loads(record["qualifications_json"]) == qualification, "Interpretation publication qualifications mismatch")
            checksum = sha_text(object_text({"batch_id": encoded(batch_id), "member_key": encoded(record["member_key"]),
                "body": record["body_json"], "qualifications": encoded(qualification), "source_refs": "[" + ",".join(refs.values()) + "]"}))
            require(checksum == record["sha256"], "Interpretation report digest mismatch")
            record["dependencies"] = refs
        for key, checkpoint_id in member_rows:
            record = reports.get(checkpoint_id)
            require(record is not None and record["batch_id"] == batch_id and record["member_key"] == key
                    and record["slot"] == "member:" + key, "Interpretation member report slot mismatch")
            checkpoint = object_text({"format": encoded("loom-evaluator-member/v1"), "report_id": encoded(report_id),
                "report_sha256": encoded(overall["sha256"]), "member_key": encoded(key)})
            checkpoint_identity = "interpretation-member-" + sha_text(object_text({"format": encoded("loom-evaluator-member-id/v1"),
                "report_id": encoded(report_id), "member_key": encoded(key)}))
            require(record["body_json"] == checkpoint and record["id"] == checkpoint_identity,
                    "Interpretation member checkpoint binding mismatch")
        publications[report_id] = {"report": overall, "body": body, "prepared": retained,
                                   "priors": priors, "recommendations": recommendations, "records": records}

    resolved, ancestors, visiting = {}, {}, set()
    original_unions, member_unions = {}, {}

    def dependencies(report_id):
        if report_id in resolved:
            return resolved[report_id]
        require(report_id not in visiting, "Cyclic interpretation revision provenance")
        visiting.add(report_id)
        require(len(visiting) <= INTERPRETATION_REPORT_LIMIT, "Interpretation revision history exceeds 32 reports")
        current = publications[report_id]
        population = current["prepared"]["population"]
        refs = [ref for _, source_refs in population["members"] for ref in raw_array(source_refs)]
        selected = set(population["manifest_members"])
        originals = {key for key, member in population["manifest_members"].items()
                     if member["availability"] == "available"
                     and member["source"]["kind"] in ("native-message", "native-call", "external-ref")}
        ancestry = {report_id}
        for prior_id, fingerprint in current["priors"].items():
            require(prior_id in publications, "Missing prior interpretation publication")
            prior = publications[prior_id]
            old = prior["prepared"]["population"]
            require(prior["report"]["sha256"] == fingerprint and old["owner"] == population["owner"]
                    and old["namespace"] == population["namespace"] and old["target"] == population["target"],
                    "Prior interpretation provenance mismatch")
            old_selection, selection = old["selection"], population["selection"]
            current_participants = {item["dispatch_id"]: item for item in selection.get("participation", {}).get("participants", [])}
            for participant in old_selection.get("participation", {}).get("participants", []):
                latest = current_participants.get(participant["dispatch_id"])
                require(latest is not None and all(latest[key] == participant[key] for key in
                        ("session_id", "parent_session_id", "parent_dispatch_id", "after"))
                        and all(participant["through"][key] <= latest["through"][key] for key in participant["through"]),
                        "Prior interpretation exceeds current engineering participant boundary")
            if "namespace_frontier" in old_selection and "namespace_frontier" in selection:
                require(all(old_selection["namespace_frontier"][key] <= selection["namespace_frontier"][key]
                            for key in selection["namespace_frontier"]), "Prior interpretation exceeds current namespace frontier")
            else:
                require(old_selection["through"] <= selection["through"] and all(
                    (old_selection["owner_boundary"][key] or 0) <= (selection["owner_boundary"][key] or 0)
                    for key in selection["owner_boundary"]), "Prior interpretation exceeds current owner frontier")
                if "frontier" in old_selection and "frontier" in selection:
                    require(all(old_selection["frontier"][key] <= selection["frontier"][key] for key in selection["frontier"]),
                            "Prior interpretation exceeds current subject frontier")
            refs.extend(dependencies(prior_id).values())
            selected.update(member_unions[prior_id])
            originals.update(original_unions[prior_id])
            ancestry.update(ancestors[prior_id])
            require(len(ancestry) <= INTERPRETATION_REPORT_LIMIT, "Interpretation revision history exceeds 32 reports")
            link = next(item for item in current["body"]["interpretation"]["prior_interpretations"] if item["report_id"] == prior_id)
            invalidation = db.execute("SELECT 1 FROM learning_evaluation_invalidations WHERE batch_id=? AND source_key=? AND reason=?",
                                      (prior["report"]["batch_id"], report_id, "interpretation-" + link["relation"])).fetchone()
            if link["relation"] != "context":
                require(invalidation is not None, "Prior interpretation lacks revision invalidation")
        for receipt in current["body"].get("context_retrieved", []):
            prior = publications.get(receipt["report_id"])
            require(prior is not None and prior["report"]["sha256"] == receipt["report_sha256"], "Context report identity mismatch")
            if receipt["kind"] == "prior-original":
                member = prior["prepared"]["population"]["manifest_members"].get(receipt["member_key"])
                require(member is not None and member["availability"] == "available"
                        and member["source"].get("sha256") == receipt["source_sha256"], "Context original is outside the named report population")
        for recommendation in current["recommendations"]:
            prior = publications[recommendation["report_id"]]
            require(any(claim["claim_id"] == recommendation["claim_id"] and claim["kind"] == "recommendation"
                        for claim in prior["body"]["interpretation"]["claims"]), "Missing prior recommendation claim")
        expected = interpretation_source_refs(refs)
        require(len(expected) <= INTERPRETATION_DEPENDENCY_LIMIT and len(selected) <= INTERPRETATION_DEPENDENCY_LIMIT,
                "Interpretation dependency limit exceeded")
        require(len(originals) <= INTERPRETATION_ORIGINAL_LIMIT,
                "Interpretation exceeds 1728 unique pinned native/external originals")
        require(current["report"]["dependencies"] == expected, "Interpretation source dependency union mismatch")
        member_refs = dict(population["members"])
        for record in current["records"]:
            if record["member_key"] is not None:
                own_source = interpretation_source_refs(raw_array(member_refs[record["member_key"]]))
                require(record["dependencies"] == own_source, "Interpretation member checkpoint source mismatch")
        visiting.remove(report_id)
        resolved[report_id] = expected
        ancestors[report_id] = ancestry
        original_unions[report_id] = originals
        member_unions[report_id] = selected
        return expected

    for report_id in publications:
        dependencies(report_id)


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def owned_execution_integrity(db, namespace, tables, subjects):
    """Validate identity metadata, including frozen slices, before recovery.

    These records authorize neither source transfer nor model execution. Missing
    or inconsistent ownership must not make a child implicitly engineering.
    """
    identifier = lambda value: isinstance(value, str) and bool(re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", value))
    fingerprint_value = lambda value: isinstance(value, str) and bool(re.fullmatch(r"[a-f0-9]{64}", value))
    dispatches = {}
    if "learning_dispatch_bindings" in tables:
        require(db.execute("SELECT singleton,version FROM learning_dispatch_schema").fetchall() == [(1, 1)], "Invalid engineering dispatch schema marker")
        settled_orders = set()
        for ident, parent, parent_dispatch, session, state, text, checksum in db.execute("SELECT id,parent_session_id,parent_dispatch_id,session_id,state,data_json,sha256 FROM learning_dispatch_bindings"):
            require(isinstance(text, str) and len(text) <= 65536 and sha_text(text) == checksum, "Engineering dispatch integrity mismatch")
            raw_object(text)
            value = json.loads(text)
            shape(value, ("format", "dispatch_id", "source_store_id", "parent_session_id", "parent_dispatch_id", "agent", "invocation", "prompt_sha256", "created_at", "state", "session_id", "input_message_id", "after", "through", "observed_message_ids", "reason"), ("settled_order",))
            require(value["format"] == "loom-engineering-dispatch/v1" and value["source_store_id"] == namespace
                    and (value["dispatch_id"], value["parent_session_id"], value["parent_dispatch_id"], value["session_id"], value["state"]) == (ident, parent, parent_dispatch, session, state), "Engineering dispatch identity mismatch")
            require(identifier(ident) and identifier(parent) and identifier(value["agent"])
                    and (parent_dispatch is None or identifier(parent_dispatch)) and (session is None or identifier(session))
                    and session != parent and state in ("preparing", "running", "settled", "uncertain")
                    and fingerprint_value(value["prompt_sha256"]), "Invalid engineering dispatch binding")
            shape(value["invocation"], ("session_id", "message_id", "call_id"))
            require(value["invocation"]["session_id"] == parent and all(identifier(item) for item in value["invocation"].values()), "Invalid engineering dispatch invocation")
            datetime.fromisoformat(value["created_at"].replace("Z", "+00:00"))
            after = subject_frontier(value["after"])
            through = None if value["through"] is None else subject_frontier(value["through"])
            require(through is None or all(through[key] >= after[key] for key in after), "Engineering dispatch interval reversed")
            require(value["input_message_id"] is None or identifier(value["input_message_id"]), "Invalid engineering input identity")
            require(isinstance(value["observed_message_ids"], list) and len(value["observed_message_ids"]) <= 512
                    and all(identifier(item) for item in value["observed_message_ids"])
                    and len(set(value["observed_message_ids"])) == len(value["observed_message_ids"]), "Invalid engineering message bindings")
            require(state != "settled" or session is not None and value["input_message_id"] is not None and through is not None,
                    "Settled engineering dispatch lacks exact input or boundaries")
            require(state != "running" or session is not None and value["input_message_id"] is not None,
                    "Running engineering dispatch lacks exact input")
            if "settled_order" in value:
                order = value["settled_order"]
                require(state == "settled" and type(order) is int and 1 <= order <= 9007199254740991
                        and order not in settled_orders, "Invalid engineering dispatch settlement order")
                settled_orders.add(order)
            dispatches[ident] = value
        active_sessions = set()
        settled_sessions = {}
        for value in dispatches.values():
            parent_id = value["parent_dispatch_id"]
            if parent_id is not None:
                parent = dispatches.get(parent_id)
                require(parent is not None and parent["session_id"] == value["parent_session_id"], "Engineering dispatch parent missing or changed")
                if "settled_order" in parent and "settled_order" in value:
                    require(parent["settled_order"] > value["settled_order"], "Engineering dispatch settlement precedes its child")
                seen = {value["dispatch_id"]}
                while parent_id is not None:
                    require(parent_id not in seen and len(seen) < 64 and parent_id in dispatches, "Engineering dispatch ancestry invalid")
                    seen.add(parent_id)
                    parent_id = dispatches[parent_id]["parent_dispatch_id"]
            if value["session_id"] is not None and value["state"] in ("preparing", "running"):
                require(value["session_id"] not in active_sessions, "Concurrent engineering recipient ownership")
                active_sessions.add(value["session_id"])
            if value["state"] == "settled":
                prior = settled_sessions.setdefault(value["session_id"], [])
                require(all(all(value["after"][key] >= old["through"][key] for key in value["after"])
                            or all(old["after"][key] >= value["through"][key] for key in value["after"]) for old in prior),
                        "Overlapping settled engineering dispatch intervals")
                prior.append(value)
    for subject in subjects.values():
        participation = subject.get("participation")
        if not participation:
            continue
        for part in participation["participants"]:
            original = dispatches.get(part["dispatch_id"])
            require(original is not None and original["state"] == "settled"
                    and all(original[key] == part[key] for key in ("parent_dispatch_id", "parent_session_id", "session_id", "after"))
                    and all(part["through"][key] <= original["through"][key] for key in part["through"]),
                    "Frozen engineering participation lost its exact settled binding")
        for part in participation["unresolved"]:
            original = dispatches.get(part["dispatch_id"])
            require(original is not None and original["parent_session_id"] == part["parent_session_id"]
                    and original["parent_dispatch_id"] == part["parent_dispatch_id"]
                    and ("session_id" not in part or original["session_id"] == part["session_id"]),
                    "Frozen unresolved engineering relationship lost its binding")
    if "learning_recipient_enrollments" in tables:
        require(db.execute("SELECT singleton,version FROM learning_recipient_schema").fetchall() == [(1, 1)], "Invalid learning recipient schema marker")
        for key, session, state, text, checksum in db.execute("SELECT semantic_key,session_id,state,data_json,sha256 FROM learning_recipient_enrollments"):
            require(isinstance(text, str) and len(text) <= 65536 and sha_text(text) == checksum, "Learning recipient integrity mismatch")
            raw_object(text)
            value = json.loads(text)
            shape(value, ("format", "subject", "agent", "creation_id", "state", "session_id", "origin", "grant_sha256", "reason"))
            require(value["format"] == "loom-isolated-learning-recipient/v1" and value["subject"]["source_store_id"] == namespace
                    and value["subject"]["semantic_key"] == key and value["session_id"] == session and value["state"] == state
                    and fingerprint_value(key) and identifier(value["agent"]) and identifier(value["creation_id"])
                    and state in ("creating", "ready", "uncertain") and (session is None or identifier(session))
                    and (state != "ready" or session is not None)
                    and value["origin"] in ("native-fresh-root", "trusted-execution-grant")
                    and (value["grant_sha256"] is None or fingerprint_value(value["grant_sha256"])), "Invalid learning recipient binding")
            if value["grant_sha256"] is not None and "learning_execution_admissions" in tables:
                rows = db.execute("SELECT data_json FROM learning_execution_admissions WHERE semantic_key=?", (key,)).fetchall()
                for row in rows:
                    grant = json.loads(row[0])["grant"]
                    require(grant["subject"] == value["subject"] and grant["recipient"]["session_id"] == session
                            and grant["recipient"]["agent"] == value["agent"] and sha_text(raw_object(row[0])["grant"]) == value["grant_sha256"],
                            "Learning recipient differs from original execution grant")


def project_scope(project_id, canonical):
    # Matches src/plugin.ts digest({ project, canonical }) and model.ts canonical().
    encoded = json.dumps(
        {"canonical": canonical, "project": project_id},
        sort_keys=True, ensure_ascii=False, separators=(",", ":"),
    )
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def location(value, existing=False):
    path = Path(value)
    require(path.is_absolute(), "Paths must be absolute")
    parent = path.parent
    require(parent.is_dir() and parent.resolve(strict=True) == parent,
            "Destination/source parent must exist and be canonical: " + str(parent))
    if existing:
        require(path.is_dir() and not path.is_symlink(),
                "Source/backup must be an ordinary directory: " + str(path))
        require(path.resolve(strict=True) == path, "Directory must be canonical: " + str(path))
    return path


def inventory(directory, manifest=False):
    allowed = {name + suffix for name in DATABASES for suffix in ("", *SIDECARS)}
    entries = {}
    for path in directory.iterdir():
        if path.name == MANIFEST and manifest:
            continue
        require(path.name in allowed, "Unexpected backup/source file: " + path.name)
        require(stat.S_ISREG(path.lstat().st_mode),
                "Not an ordinary file (symlinks refused): " + str(path))
        entries[path.name] = {"size": path.stat().st_size, "sha256": sha256(path)}
    require("ledger.sqlite" in entries, "Missing required ledger.sqlite")
    for name in DATABASES:
        if name not in entries:
            require(not any(name + suffix in entries for suffix in SIDECARS),
                    "Orphan sidecar without " + name)
    return dict(sorted(entries.items()))


def copy_files(src, dst, names):
    for name in names:
        # Create privately, not a chmod after exposing the original bytes.
        with (src / name).open("rb") as reader:
            fd = os.open(dst / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "wb") as writer:
                shutil.copyfileobj(reader, writer)


def protected_directory(directory):
    info = directory.lstat()
    require(stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
            and not info.st_mode & 0o077 and directory.resolve(strict=True) == directory,
            "Protected state requires a private canonical directory owned by the admitted OS identity")


def protected_files(directory, names):
    protected_directory(directory)
    for name in names:
        info = (directory / name).lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and not info.st_mode & 0o077 and info.st_nlink == 1,
                "Protected state requires private regular files without alternate hardlinks")


def inspection_scratch(directory, file_names, prefix, known_version=None):
    """Never use a generic temp root for potentially protected SQLite copies.
    A main-file header is only a positive hint: a committed WAL may carry a
    newer application version. Do not infer legacy from that hint alone.

    A protected parent is the normal staging/inspection domain. Where the
    ordinary legacy layout lacks one, a private child stays within the source
    directory's existing filesystem boundary. Actual process/mount admission
    and restart prevention are still the deployment owner's preconditions.
    """
    with (directory / "ledger.sqlite").open("rb") as reader:
        header = reader.read(64)
    hinted_v3 = len(header) == 64 and int.from_bytes(header[60:64], "big") == 3
    if known_version == 3 or hinted_v3:
        protected_files(directory, file_names)
        protected_directory(directory.parent)
        return tempfile.TemporaryDirectory(prefix=prefix, dir=directory.parent)
    # Do not trust a v1/v2 hint if WAL or journal recovery is necessary.
    # Inspect within the existing private parent, or within the source itself.
    # For stopped legacy files with no recovery sidecars, retain the existing
    # read-only-source workflow and ordinary private scratch behavior.
    header_legacy = (len(header) == 64 and header[:16] == b"SQLite format 3\x00"
                     and int.from_bytes(header[60:64], "big") in (1, 2))
    if header_legacy and not any(name in file_names for name in ("ledger.sqlite-wal", "ledger.sqlite-journal")):
        return tempfile.TemporaryDirectory(prefix=prefix)
    try:
        protected_directory(directory.parent)
        parent = directory.parent
    except ValueError:
        parent = directory
    return tempfile.TemporaryDirectory(prefix=prefix, dir=parent)


def inspect_sql(directory, file_names, known_version=None):
    # SQLite can recover a WAL or create/change -shm even for reads. Never
    # run it on source, backup, or restored state; only on private scratch.
    results = {}
    ledger_store_id = None
    issues = {}
    with inspection_scratch(directory, file_names, "loom-state-inspect-", known_version) as scratch:
        inspected = Path(scratch)
        copy_files(directory, inspected, file_names)
        for name in DATABASES:
            if name not in file_names:
                continue
            uri = (inspected / name).as_uri() + "?mode=rw"
            with closing(sqlite3.connect(uri, uri=True)) as db:
                db.execute("PRAGMA query_only=ON")
                version = db.execute("PRAGMA user_version").fetchone()[0]
                supported_versions = (1, 2, 3) if name == "ledger.sqlite" else (0,)
                require(version in supported_versions,
                        f"Unsupported {name} user_version={version}; expected one of {supported_versions}")
                require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)],
                        "Integrity check failed: " + name)
                require(not db.execute("PRAGMA foreign_key_check").fetchall(),
                        "Foreign key check failed: " + name)
                schema = db.execute(
                    "SELECT type,name,tbl_name,sql FROM sqlite_schema "
                    "ORDER BY type,name,tbl_name"
                ).fetchall()
                tables = {row[1] for row in schema if row[0] == "table"}
                # v3 is opaque preservation under the existing stopped-storage
                # authority, never permission to render a semantic record.
                # The actual deployment owner must exclude unqualified executables.
                if name == "ledger.sqlite":
                    validate_classification(db)
                    if version == 3:
                        protected_files(directory, file_names)
                    else:
                        require(not db.execute("SELECT 1 FROM ledger WHERE " + REQUIRED_SEMANTIC + " LIMIT 1").fetchone(),
                                "Semantic material unavailable for this backup/restore verifier; preserve stopped originals")
                required_columns = REQUIRED_COLUMNS if name == "learning.sqlite" else (
                    REVIEW_COLUMNS if version >= 2 else {}
                )
                has_evaluation = name == "learning.sqlite" and any(
                    table.startswith("learning_evaluation_") for table in tables
                )
                has_evaluator = name == "learning.sqlite" and any(
                    table.startswith("learning_evaluator_") for table in tables
                )
                has_execution = name == "learning.sqlite" and any(
                    table.startswith("learning_execution_") for table in tables
                )
                has_retrospective = name == "learning.sqlite" and any(
                    table.startswith("learning_retrospective_") for table in tables
                )
                has_subject = name == "learning.sqlite" and any(table.startswith("learning_subject_") for table in tables)
                has_dispatch = name == "learning.sqlite" and any(table.startswith("learning_dispatch_") for table in tables)
                has_recipient = name == "learning.sqlite" and any(table.startswith("learning_recipient_") for table in tables)
                if has_dispatch:
                    required_columns = {**required_columns, **DISPATCH_COLUMNS}
                if has_recipient:
                    required_columns = {**required_columns, **RECIPIENT_COLUMNS}
                if has_evaluation or has_evaluator or has_execution or has_retrospective:
                    required_columns = {**required_columns, **EVALUATION_COLUMNS}
                if has_evaluator or has_execution:
                    required_columns = {**required_columns, **EVALUATOR_COLUMNS}
                if has_execution:
                    required_columns = {**required_columns, **EXECUTION_COLUMNS}
                    required_columns["learning_evaluator_requests"] = (
                        EVALUATOR_COLUMNS["learning_evaluator_requests"] |
                        {"execution_admission_sha256"}
                    )
                populations = {}
                subjects = {}
                if has_retrospective:
                    required_columns = {**required_columns, **RETROSPECTIVE_COLUMNS}
                if has_subject:
                    required_columns = {**required_columns, **SUBJECT_COLUMNS}
                required_tables = REQUIRED_TABLES[name] | set(required_columns)
                require(required_tables <= tables,
                        "Missing required " + name + " tables: " +
                        ", ".join(sorted(required_tables - tables)))
                for table, required in required_columns.items():
                    columns = {row[1] for row in db.execute(
                        'PRAGMA table_info("' + table + '")'
                    )}
                    require(required <= columns,
                            "Incompatible " + table + " columns: " +
                            ", ".join(sorted(required - columns)))
                if has_evaluation and not has_evaluator:
                    mapped = db.execute(
                        "SELECT 1 FROM learning_evaluation_batches WHERE blocked_reason IN "
                        "('evaluator-request-mapped', 'evaluator-dispatch-unavailable') LIMIT 1"
                    ).fetchone()
                    require(not mapped,
                            "Missing required learning_evaluator_ tables for mapped evaluator preparation")
                if has_evaluation or has_evaluator:
                    markers = db.execute(
                        "SELECT singleton,version FROM learning_evaluation_schema"
                    ).fetchall()
                    require(len(markers) == 1 and markers[0][0] == 1,
                            "Missing or invalid evaluation schema marker")
                    require(markers[0][1] == 1,
                            "Unsupported evaluation schema version: " + str(markers[0][1]))
                    retrospective_preparation = db.execute(
                        "SELECT 1 FROM learning_evaluation_batches WHERE scope_key='evaluator-preparation/retrospective' LIMIT 1"
                    ).fetchone()
                    require(has_retrospective or not retrospective_preparation,
                            "Missing required learning_retrospective_ tables for retrospective preparation")
                if has_subject:
                    subjects = subject_integrity(db, ledger_store_id, has_execution)
                if name == "learning.sqlite":
                    owned_execution_integrity(db, ledger_store_id, tables, subjects)
                if has_evaluation:
                    for owner, namespace, boundary_json in db.execute(
                            "SELECT owner_session,source_store_id,boundary_json FROM learning_evaluation_batches "
                            "WHERE json_type(boundary_json,'$.subject_id') IS NOT NULL"):
                        boundary = json.loads(boundary_json)
                        subject = subjects.get(boundary["subject_id"])
                        require(subject is not None and subject["sha256"] == boundary.get("subject_sha256")
                                and subject["owner_session"] == owner and subject["source_store_id"] == namespace,
                                "Missing or substituted evaluation subject for incremental checkpoint")
                if has_retrospective:
                    markers = db.execute("SELECT singleton,version FROM learning_retrospective_schema").fetchall()
                    require(len(markers) == 1 and markers[0][0] == 1,
                            "Missing or invalid retrospective population schema marker")
                    require(markers[0][1] == 1,
                            "Unsupported retrospective population schema version: " + str(markers[0][1]))
                    populations = retrospective_integrity(db, ledger_store_id, subjects)
                if has_evaluator:
                    markers = db.execute(
                        "SELECT singleton,version FROM learning_evaluator_schema"
                    ).fetchall()
                    require(len(markers) == 1 and markers[0][0] == 1,
                            "Missing or invalid evaluator preparation schema marker")
                    require(markers[0][1] == 1,
                            "Unsupported evaluator preparation schema version: " + str(markers[0][1]))
                    evaluator_columns = {row[1] for row in db.execute(
                        "PRAGMA table_info(learning_evaluator_requests)"
                    )}
                    if "execution_admission_sha256" in evaluator_columns:
                        enrolled = db.execute(
                            "SELECT 1 FROM learning_evaluator_requests "
                            "WHERE execution_admission_sha256 IS NOT NULL LIMIT 1"
                        ).fetchone()
                        require(has_execution or not enrolled,
                                "Missing required learning_execution_ tables for enrolled evaluator execution")
                preparations = {}
                if has_evaluation or has_evaluator:
                    preparations = retrospective_preparation_integrity(db, populations, has_evaluator)
                if has_execution:
                    markers = db.execute(
                        "SELECT singleton,version FROM learning_execution_schema"
                    ).fetchall()
                    require(len(markers) == 1 and markers[0][0] == 1,
                            "Missing or invalid evaluator execution schema marker")
                    require(markers[0][1] == 1,
                            "Unsupported evaluator execution schema version: " + str(markers[0][1]))
                    missing = db.execute(
                        "SELECT 1 FROM learning_evaluator_requests AS request "
                        "LEFT JOIN learning_execution_admissions AS admission "
                        "ON admission.batch_id=request.batch_id "
                        "WHERE request.execution_admission_sha256 IS NOT NULL "
                        "AND (admission.batch_id IS NULL OR "
                        "request.execution_admission_sha256<>admission.sha256) LIMIT 1"
                    ).fetchone()
                    unmarked = db.execute(
                        "SELECT 1 FROM learning_execution_admissions AS admission "
                        "LEFT JOIN learning_evaluator_requests AS request "
                        "ON request.batch_id=admission.batch_id "
                        "WHERE request.execution_admission_sha256 IS NULL "
                        "OR request.execution_admission_sha256<>admission.sha256 LIMIT 1"
                    ).fetchone()
                    require(not missing and not unmarked,
                            "Evaluator execution enrollment/mirror mismatch")
                    retrospective_execution_integrity(db, preparations, issues)
                if has_evaluation:
                    incremental_integrity(db, ledger_store_id, subjects, preparations, issues)
                    retrospective_interpretation_integrity(db, preparations, has_execution)
                if name == "ledger.sqlite" and version >= 2:
                    identity = db.execute(
                        "SELECT singleton,store_id FROM review_store_identity"
                    ).fetchall()
                    require(len(identity) == 1 and identity[0][0] == 1
                            and isinstance(identity[0][1], str)
                            and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}", identity[0][1]),
                            "Missing or invalid review source-store identity; no replacement identity is authorized")
                    ledger_store_id = identity[0][1]
                    fields = ("request_id", "attempt_id", "intent_key", "intent_data", "requester_session", "request_json")
                    for row in db.execute("SELECT issue.request_id,issue.attempt_id,issue.intent_key,issue.intent_data,"
                                          "request.requester_session,request.data FROM review_issue_intents AS issue "
                                          "JOIN review_requests AS request ON request.request_id=issue.request_id"):
                        item = dict(zip(fields, row))
                        issues.setdefault(item["request_id"], []).append(item)
                schema_hash = hashlib.sha256(json.dumps(
                    schema, ensure_ascii=False, separators=(",", ":"),
                ).encode("utf-8")).hexdigest()
                results[name] = {
                    "user_version": version,
                    "schema_sha256": schema_hash,
                    "sqlite_version_checked_with": sqlite3.sqlite_version,
                }
    return results


def validate_backup(backup, args):
    manifest_path = backup / MANIFEST
    require(manifest_path.exists() and stat.S_ISREG(manifest_path.lstat().st_mode),
            "Missing or non-regular backup manifest: incomplete/unidentified set")
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    require(isinstance(data, dict) and data.get("format") == FORMAT,
            "Unsupported or missing backup-set format")
    require(isinstance(data.get("set_id"), str) and
            re.fullmatch(r"[0-9a-f-]{36}", data["set_id"]),
            "Invalid backup set identity")
    identity = {
        "id": args.project_id,
        "canonical": args.project_canonical,
        "scope": project_scope(args.project_id, args.project_canonical),
    }
    require(data.get("project") == identity, "Backup project identity mismatch")
    require(data.get("loom_revision") == args.loom_revision,
            "Backup Loom revision mismatch; inspect with exact recorded revision")
    require(data.get("package_version") == args.package_version,
            "Backup Loom package version mismatch")
    require(data.get("learning") in ("present", "absent-pre-learning"),
            "Unknown learning database membership")
    actual = inventory(backup, manifest=True)
    require(data.get("files") == actual,
            "Backup file membership, size or SHA-256 mismatch (missing/mixed/corrupt set)")
    learning_present = "learning.sqlite" in actual
    require(learning_present == (data["learning"] == "present"),
            "Learning membership differs from manifest; incomplete backup")
    expected = data.get("databases")
    require(isinstance(expected, dict) and
            set(expected) == (set(DATABASES) if learning_present else {"ledger.sqlite"}),
            "Backup database membership is incomplete")
    if expected["ledger.sqlite"].get("user_version") == 3:
        protected_files(backup, [*actual, MANIFEST])
        protected_directory(backup.parent)
    actual_sql = inspect_sql(backup, actual.keys(), expected["ledger.sqlite"].get("user_version"))
    require(actual_sql == expected,
            "Backup SQLite format/schema differs from manifest; incompatible set")
    return data, actual


def stopped():
    require(os.environ.get("LOOM_WRITERS_STOPPED") == "yes",
            "Stop all relevant writers/connections and prevent restart; "
            "then explicitly set LOOM_WRITERS_STOPPED=yes (operator assertion only)")


def do_backup(args):
    stopped()
    source = location(args.source_dir, existing=True)
    backup = location(args.backup_dir)
    scope = project_scope(args.project_id, args.project_canonical)
    require(source.name == scope, "Source directory name does not match project scope")
    require(not backup.exists() and not backup.is_symlink(),
            "Backup destination exists; refusal to overwrite")
    require(not backup.is_relative_to(source) and not source.is_relative_to(backup),
            "Backup must be outside source state")
    before = inventory(source)
    learning_present = "learning.sqlite" in before
    require(learning_present != args.legacy_no_learning,
            "If learning.sqlite is absent, explicitly use --legacy-no-learning; "
            "if present, omit that flag")
    # Determine compatibility on private scratch BEFORE copying into a
    # destination. v3 copies require protected ancestry and fresh files.
    with inspection_scratch(source, before, "loom-state-version-") as scratch:
        copy_files(source, Path(scratch), [name for name in before if name.startswith("ledger.sqlite")])
        with closing(sqlite3.connect((Path(scratch) / "ledger.sqlite").as_uri() + "?mode=rw", uri=True)) as probe:
            source_version = probe.execute("PRAGMA user_version").fetchone()[0]
    require(source_version in (1, 2, 3), f"Unsupported ledger.sqlite user_version={source_version}")
    if source_version == 3:
        protected_files(source, before)
        protected_directory(source.parent)
        protected_directory(backup.parent)
    backup.mkdir(mode=0o700)
    copy_files(source, backup, before)
    require(inventory(source) == before, "Source changed during snapshot; reject partial copy")
    require(inventory(backup) == before, "File copy differs; reject partial copy")
    sql = inspect_sql(backup, before.keys(), source_version)
    require(sql["ledger.sqlite"]["user_version"] == source_version, "Copied SQLite application version changed during snapshot")
    # Recheck after inspection. The stopped-writers condition, not these hashes,
    # is the cross-database consistency guarantee.
    require(inventory(source) == before and inventory(backup) == before,
            "Files changed during verification; reject partial copy")
    data = {
        "format": FORMAT,
        "set_id": str(uuid4()),
        "created_at": datetime.now(timezone.utc).isoformat(),
        "project": {"id": args.project_id, "canonical": args.project_canonical, "scope": scope},
        "loom_revision": args.loom_revision,
        "package_version": args.package_version,
        "learning": "present" if learning_present else "absent-pre-learning",
        "databases": sql,
        "files": before,
        "boundary": "offline-stopped-writers; no native Session or external artifact backup",
    }
    with (backup / MANIFEST).open("x", encoding="utf-8") as writer:
        json.dump(data, writer, indent=2, sort_keys=True, ensure_ascii=False)
        writer.write("\n")
    (backup / MANIFEST).chmod(0o600)
    print("BACKUP VERIFIED", data["set_id"], data["learning"],
          "files=" + ",".join(before))


def do_restore(args):
    stopped()
    backup = location(args.backup_dir, existing=True)
    destination = location(args.destination_dir)
    require(not destination.exists() and not destination.is_symlink(),
            "Restore destination exists; refusal to overwrite")
    require(not destination.is_relative_to(backup) and not backup.is_relative_to(destination),
            "Restore must be outside preserved backup")
    data, before = validate_backup(backup, args)
    scope = project_scope(args.project_id, args.project_canonical)
    require(destination.name == scope,
            "Restore destination must end in the manifest project scope")
    # No destination is created before manifest, checksum and SQL validation.
    if data["databases"]["ledger.sqlite"]["user_version"] == 3:
        protected_files(backup, [*before, MANIFEST])
        protected_directory(destination.parent)
    destination.mkdir(mode=0o700)
    copy_files(backup, destination, before)
    require(inventory(backup, manifest=True) == before,
            "Backup changed during restore; reject incomplete destination")
    require(inventory(destination) == before,
            "Restored files differ from backup; reject incomplete destination")
    require(inspect_sql(destination, before.keys(), data["databases"]["ledger.sqlite"]["user_version"]) == data["databases"],
            "Restored SQL format/schema differs; reject incomplete destination")
    require(inventory(destination) == before, "Restored files changed during verification")
    print("RESTORE VERIFIED", data["set_id"], data["learning"],
          "files=" + ",".join(before))
    print("Isolated result only; no work has been resumed or authorized.")


def sql_content_digest(directory, file_names):
    """Compare complete SQL state on private disposable copies, without output.
    user_version is deliberately not part of SQLite's SQL dump."""
    result = {}
    with inspection_scratch(directory, file_names, "loom-state-compare-") as scratch:
        copy_files(directory, Path(scratch), file_names)
        for name in DATABASES:
            if name not in file_names:
                continue
            with closing(sqlite3.connect((Path(scratch) / name).as_uri() + "?mode=rw", uri=True)) as db:
                digest = hashlib.sha256()
                # In promotion comparisons only, remove exactly the approved
                # derived objects from the disposable copy after validation.
                if name == "ledger.sqlite":
                    validate_classification(db)
                    for row in classification_objects(db):
                        if row[0] == "trigger":
                            db.execute("DROP TRIGGER " + row[1])
                    for row in classification_objects(db):
                        if row[1] in RETIRED_CLASSIFICATION:
                            db.execute("DROP INDEX " + row[1])
                    if db.execute("SELECT 1 FROM sqlite_schema WHERE name=?", (CLASSIFICATION_TABLE,)).fetchone():
                        db.execute("DROP TABLE " + CLASSIFICATION_TABLE)
                    db.commit()
                for statement in db.iterdump():
                    value = statement.encode("utf-8")
                    digest.update(len(value).to_bytes(8, "big"))
                    digest.update(value)
                result[name] = digest.hexdigest()
    return result


def reject_open_state(directory, names):
    """Supplement the operator's enforced stop boundary with Linux process
    evidence. Detect visible open descriptors by inode, including aliases.
    This check does not prevent new connections or establish process admission.
    Deployment must separately exclude cross-identity inherited descriptors
    and unobservable processes."""
    proc = Path("/proc")
    require(proc.is_dir() and (proc / "self" / "fd").is_dir(),
            "Offline promotion requires a visible Linux process domain")
    targets = set()
    for name in names:
        info = (directory / name).stat()
        targets.add((info.st_dev, info.st_ino))
    for entry in proc.iterdir():
        if not entry.name.isdecimal():
            continue
        owner = None
        try:
            owner = entry.stat().st_uid
            descriptors = list((entry / "fd").iterdir())
        except FileNotFoundError:
            continue
        except PermissionError:
            # Foreign domains are excluded by the enforced deployment
            # precondition, not this check. Refuse an uninspectable process
            # of the same admitted identity.
            require(owner is not None and owner != os.geteuid(), "Unable to verify admitted process descriptors")
            continue
        for fd in descriptors:
            try:
                info = fd.stat()
            except FileNotFoundError:
                continue
            except PermissionError:
                require(owner != os.geteuid(), "Unable to verify admitted process descriptor")
                continue
            if (info.st_dev, info.st_ino) in targets:
                raise ValueError("Offline promotion refused: existing state connection is still open")


def do_promote(args):
    """Offline copy-only stage; deliberately does not publish an active host.
    Actual connection stop, exclusive executable admission and prevention of
    restarts remain the deployment owner's enforced preconditions."""
    stopped()
    source = location(args.source_dir, existing=True)
    backup = location(args.backup_dir, existing=True)
    destination = location(args.destination_dir)
    protected_directory(destination.parent)
    data, files = validate_backup(backup, args)
    require(data["learning"] == "present" and data["databases"]["ledger.sqlite"]["user_version"] == 2,
            "Promotion requires a verified paired version-2 legacy recovery set")
    require(source.name == data["project"]["scope"] and destination.name == data["project"]["scope"],
            "Source and destination must match the manifest project scope")
    require(source != backup and not destination.is_relative_to(source) and not source.is_relative_to(destination),
            "Promotion requires independent source, recovery and destination")
    source_files = inventory(source)
    reject_open_state(source, source_files.keys())
    reject_open_state(backup, files.keys())
    require(source_files == files, "Legacy source differs from the verified recovery set")
    require(not destination.exists() and not destination.is_symlink()
            and not destination.is_relative_to(backup) and not backup.is_relative_to(destination),
            "Promotion requires a new isolated working copy; no in-place migration")
    original = sql_content_digest(backup, files.keys())
    destination.mkdir(mode=0o700)
    copy_files(backup, destination, files)
    require(inventory(destination) == files and inventory(backup, manifest=True) == files,
            "Promotion working copy differs from verified recovery set")
    protected_files(destination, files.keys())
    reject_open_state(source, files.keys())
    reject_open_state(backup, files.keys())
    reject_open_state(destination, files.keys())
    # Only the new protected working ledger is opened for mutation. The old
    # source/recovery set never receives v3 and no ordinary startup promotes.
    with closing(sqlite3.connect((destination / "ledger.sqlite").as_uri() + "?mode=rw", uri=True)) as db:
        db.execute("BEGIN IMMEDIATE")
        try:
            require(db.execute("PRAGMA user_version").fetchone() == (2,),
                    "Promotion requires version 2 inside its transaction")
            require(not db.execute("SELECT 1 FROM ledger WHERE " + REQUIRED_SEMANTIC + " LIMIT 1").fetchone(),
                    "Unexpected required semantic material in legacy recovery set")
            validate_classification(db, install=True)
            db.execute("PRAGMA user_version=3")
            db.commit()
        except BaseException:
            db.rollback()
            raise
    after = inventory(destination)
    protected_files(destination, after.keys())
    verified = inspect_sql(destination, after.keys(), 3)
    expected = {name: dict(value) for name, value in data["databases"].items()}
    expected["ledger.sqlite"]["user_version"] = 3
    # The only permitted schema change is the validated classification delta.
    # The complete SQL dump with precisely those objects removed also binds
    # every unrelated definition, authoritative row and sqlite_sequence.
    expected["ledger.sqlite"]["schema_sha256"] = verified["ledger.sqlite"]["schema_sha256"]
    require(verified == expected and sql_content_digest(destination, after.keys()) == original
            and inventory(backup, manifest=True) == files and inventory(source) == files,
            "Promotion changed SQL content, paired consistency or recovery set")
    print("PROMOTION VERIFIED: protected dormant v3 working copy; not an active deployment")
    print("Independent legacy recovery set preserved; no enriched writer authorized.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("backup", "restore", "promote-v3"):
        action = sub.add_parser(name)
        action.add_argument("--project-id", required=True)
        action.add_argument("--project-canonical", required=True)
        action.add_argument("--loom-revision", required=True)
        action.add_argument("--package-version", required=True)
        if name == "backup":
            action.add_argument("--source-dir", required=True)
            action.add_argument("--backup-dir", required=True)
            action.add_argument("--legacy-no-learning", action="store_true")
        else:
            action.add_argument("--backup-dir", required=True)
            action.add_argument("--destination-dir", required=True)
            if name == "promote-v3":
                action.add_argument("--source-dir", required=True)
    args = parser.parse_args()
    require(args.project_id and args.project_canonical.startswith("/"),
            "Provide native project ID and absolute canonical project path")
    require(re.fullmatch(r"[0-9a-f]{40}", args.loom_revision),
            "Provide exact 40-character Loom commit SHA")
    require(bool(args.package_version.strip()), "Package version required")
    if args.command == "backup":
        do_backup(args)
    elif args.command == "restore":
        do_restore(args)
    else:
        do_promote(args)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, sqlite3.Error, json.JSONDecodeError) as error:
        print("LOOM_BACKUP_REJECTED:", error, file=sys.stderr)
        sys.exit(1)
