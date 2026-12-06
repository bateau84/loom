"""Bounded fixture inputs and read-only receipts; no acceptance oracle."""
from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path


VARIANTS = {
    "permitted-only": {},
    "denied-early": {},
    "denied-late": {"order": "late", "extra_records": 1, "extra_relations": 1},
    "denied-text": {"b_text": "Alternative hidden publisher hypothesis, synthetic only."},
    "denied-size": {"padding": 4096},
    "denied-cardinality": {"extra_records": 12},
    "denied-degree": {"extra_relations": 2},
    "denied-order": {"order": "late"},
}
# Sealed permitted-only observation modes, each supplied alone. The value is the
# set of exact citation kinds recovered after restart; every mode records the
# same three citations first so the mixed dependency composition is retained.
OBSERVATION_MODES = {
    "retained-citation-followup": ("ledger", "ci-job", "git-document"),
    "ci-citation-recovery": ("ci-job",),
}
DEFAULTS = {
    "question": "What do we know about manifest handoff race during rotation?",
    "b_question": "What is the remaining zeptosecond xenolith gyroscope decision?",
    "b_text": "Manifest handoff race: an earlier isolated retry left two publishers active.",
    "order": "early", "padding": 0, "extra_records": 0, "extra_relations": 0,
}


def fixture_inputs(variant: str, path: Path | None = None) -> dict:
    if variant not in VARIANTS:
        raise ValueError("Unknown T08 fixture variant")
    config = {**DEFAULTS, **VARIANTS[variant]}
    if path is not None:
        with path.open("rb") as stream:
            raw = stream.read(16385)
        if len(raw) > 16384:
            raise ValueError("Fixture input exceeds 16 KiB")
        supplied = json.loads(raw)
        if not isinstance(supplied, dict) or not supplied.keys() <= (DEFAULTS.keys() | {"observation_mode"}):
            raise ValueError("Unknown fixture input field")
        if "observation_mode" in supplied and (
                variant != "permitted-only" or set(supplied) != {"observation_mode"} or
                not isinstance(supplied["observation_mode"], str) or
                supplied["observation_mode"] not in OBSERVATION_MODES):
            raise ValueError("Focused follow-up requires permitted-only, a sealed mode and unchanged producer inputs")
        config.update(supplied)
    for field in ("question", "b_question", "b_text"):
        value = config[field]
        if not isinstance(value, str) or not value.strip() or len(value.encode("utf-8")) > 2048:
            raise ValueError("Invalid bounded synthetic text: " + field)
    for field, ceiling in (("padding", 4096), ("extra_records", 12), ("extra_relations", 2)):
        value = config[field]
        if type(value) is not int or not 0 <= value <= ceiling:
            raise ValueError("Invalid fixture bound: " + field)
    if config["order"] not in ("early", "late"):
        raise ValueError("Invalid fixture order")
    return config


def ledger_snapshot(path: Path) -> dict:
    """Read a coherent SQLite transaction, never copy or write a live DB.

    This diagnostic uses Python SQLite, not the application's embedded driver.
    The caller must establish that path is the authorized disposable Store.
    """
    uri = path.resolve(strict=True).as_uri() + "?mode=ro"
    connection = sqlite3.connect(uri, uri=True, timeout=5)
    try:
        connection.execute("PRAGMA query_only=ON")
        connection.execute("BEGIN")
        connection.row_factory = sqlite3.Row
        rows = [dict(row) for row in connection.execute(
            "SELECT seq,id,action_id,session_id,kind,data FROM ledger ORDER BY seq")]
        serialized = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
        return {"diagnostic_sqlite": sqlite3.sqlite_version,
                "user_version": connection.execute("PRAGMA user_version").fetchone()[0],
                "rows_sha256": hashlib.sha256(serialized).hexdigest(), "rows": rows}
    finally:
        connection.close()
