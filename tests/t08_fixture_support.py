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


def install_owner_probe(root: Path, env: dict, output: Path) -> dict:
    """Observe actual gh exec attempts without replacing transport or bytes.

    The shim immediately execs the same binary with the same arguments and
    inherited environment. It records only repository endpoint and timing,
    never environment, credentials, stderr, or additional CLI arguments.
    """
    import os
    import shutil
    import sys

    executable = shutil.which("gh", path=env["PATH"])
    if executable is None:
        raise RuntimeError("Existing authorized gh CLI unavailable")
    real = str(Path(executable).resolve(strict=True))
    trace = output / "owner-io.ndjson"
    trace.touch(mode=0o600, exist_ok=False)
    directory = root / "observed-bin"
    directory.mkdir(mode=0o700)
    wrapper = directory / "gh"
    wrapper.write_text(f"#!{sys.executable}\n" +
        "import json, os, sys, time\n"
        f"real = {real!r}\ntrace = {str(trace)!r}\n"
        "args = sys.argv[1:]\n"
        "if args and args[0] == 'api' and (args[-1] == '/repos/bateau84/loom' or args[-1].startswith('/repos/bateau84/loom/')):\n"
        "    row = json.dumps({'event': 'gh-exec-attempt', 'endpoint': args[-1], 'pid': os.getpid(), 'at_ns': time.time_ns()}) + '\\n'\n"
        "    with open(trace, 'a', encoding='utf-8') as stream:\n"
        "        stream.write(row)\n"
        "os.execv(real, [real, *args])\n", encoding="utf-8")
    wrapper.chmod(0o700)
    env["PATH"] = str(directory) + os.pathsep + env["PATH"]
    with open(real, "rb") as stream:
        binary_sha256 = hashlib.file_digest(stream, "sha256").hexdigest()
    return {"cli": real, "cli_sha256": binary_sha256,
            "observation": "exec attempts only; actual successful owner bytes remain in native results"}
