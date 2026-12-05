"""Private test-fixture custody, not a production security protocol."""
from __future__ import annotations

import fcntl
import hashlib
import json
import os
import stat
from pathlib import Path
from contextlib import contextmanager

READY = "fixture-ready.json"
APPROVAL = "fixture-approved.sha256"
STARTED = "fixture-resume-started"
ABANDONED = "fixture-abandoned"
JOURNAL = "fixture-gate-attempts.ndjson"
GATE_FILES = {READY, APPROVAL, STARTED, ABANDONED, JOURNAL}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def private_directory(path):
    st = path.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.geteuid() or st.st_mode & 0o077:
        raise RuntimeError("Fixture directory is not under private operator custody")
    return [st.st_dev, st.st_ino]


def inventory(root, excluded=()):
    """Bounded complete byte inventory; no traversal through symlinks."""
    root = root.resolve(strict=True)
    rows = {}
    total = 0
    def fail(error):
        raise error

    for parent, dirs, files in os.walk(root, followlinks=False, onerror=fail):
        for name in sorted(dirs + files):
            path = Path(parent) / name
            rel = path.relative_to(root).as_posix()
            if rel in excluded:
                if name in dirs:
                    dirs.remove(name)
                continue
            st = path.lstat()
            entry = {"mode": stat.S_IMODE(st.st_mode)}
            if stat.S_ISLNK(st.st_mode):
                target = path.resolve(strict=True)
                if not target.is_relative_to(root):
                    raise RuntimeError("Inventory link escapes its root: " + rel)
                entry.update(kind="link", target=os.readlink(path))
            elif stat.S_ISDIR(st.st_mode):
                entry.update(kind="directory")
            elif stat.S_ISREG(st.st_mode):
                total += st.st_size
                if total > 8 * 1024**3:
                    raise RuntimeError("Inventory byte bound exceeded")
                entry.update(kind="file", size=st.st_size, sha256=digest(path))
            else:
                raise RuntimeError("Unsupported stopped inventory entry: " + rel)
            rows[rel] = entry
            if len(rows) > 100000:
                raise RuntimeError("Inventory entry bound exceeded")
    return rows


def exclusive(path, content):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())


def manifest(output, context):
    return {"format": "loom-t08-stopped/v1", "directory": str(output),
            "directory_identity": private_directory(output),
            "fixture_identity": private_directory(output / "fixture"),
            "context": context, "files": inventory(output, GATE_FILES)}


def seal(output, context):
    if any(os.path.lexists(output / name) for name in GATE_FILES - {JOURNAL}):
        raise RuntimeError("Fixture gate already exists")
    exclusive(output / READY, json.dumps(manifest(output, context), sort_keys=True, indent=2) + "\n")


def read_private(path):
    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or st.st_uid != os.geteuid() or st.st_mode & 0o077:
        raise RuntimeError("Gate receipt is not a private regular file: " + path.name)
    return path.read_bytes()


def verify(output, context, authority):
    private_directory(output)
    if not authority:
        raise RuntimeError("Current eligible operator authority not confirmed")
    if any(os.path.lexists(output / name) for name in (STARTED, ABANDONED)):
        raise RuntimeError("Fixture already consumed or abandoned")
    raw = read_private(output / READY)
    approval = read_private(output / APPROVAL)
    expected = hashlib.sha256(raw).hexdigest().encode("ascii")
    if approval not in (expected, expected + b"\n"):
        raise RuntimeError("Reviewer approval does not bind this stopped manifest")
    if json.loads(raw) != manifest(output, context):
        raise RuntimeError("Stopped fixture, receipts or execution identity changed")
    return expected.decode("ascii")


@contextmanager
def custody_lock(output):
    private_directory(output)
    fd = os.open(output, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        os.close(fd)


def claim(output, context, authority):
    with custody_lock(output):
        approved = verify(output, context, authority)
        exclusive(output / STARTED, approved + "\n")
        return approved


def abandon(output):
    with custody_lock(output):
        if os.path.lexists(output / STARTED):
            raise RuntimeError("Resume already attempted; retain evidence instead")
        exclusive(output / ABANDONED, "Abandoned; retain until authorized cleanup.\n")
