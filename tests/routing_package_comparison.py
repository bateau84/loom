"""Compare routing package bytes; this does not prove npm inventory completeness."""

import os
from pathlib import Path
import re
import stat
import subprocess
import tarfile


ROOT_FILES = {"README.md", "package.json", "server.ts"}
ROOT_DIRS = {"docs", "examples", "src"}


def compare_package(repo: Path, revision: str, artifact: Path, installed: Path) -> set[str]:
    """Reject anything not byte-identical to an allowed blob in the exact Git commit.

    The caller must bind the selected archive and the routing process to this
    installed directory. This does not reconstruct npm's expected inventory.
    """
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("revision must be a full Git commit ID")
    actual = subprocess.check_output(
        ["git", "-C", str(repo), "rev-parse", "--verify", revision + "^{commit}"],
        text=True,
    ).strip()
    if actual != revision:
        raise ValueError("revision is not the exact commit")
    tree = subprocess.check_output(
        ["git", "-C", str(repo), "ls-tree", "-rz", "--full-tree", revision]
    )
    candidates = {}
    for entry in tree.split(b"\0"):
        if not entry:
            continue
        meta, raw_path = entry.split(b"\t", 1)
        mode, kind, oid = meta.split(b" ")
        path = raw_path.decode("utf-8", "strict")
        parts = path.split("/")
        allowed = (len(parts) == 1 and path in ROOT_FILES) or (
            len(parts) > 1 and parts[0] in ROOT_DIRS
        )
        if allowed:
            if kind != b"blob" or mode not in (b"100644", b"100755"):
                raise ValueError("unsupported Git entry: " + path)
            candidates[path] = oid.decode("ascii")

    packed = {}
    with tarfile.open(artifact, "r:gz") as archive:
        for member in archive:
            name = member.name
            parts = name.split("/")
            if (len(parts) < 2 or parts[0] != "package"
                    or any(part in ("", ".", "..") for part in parts)
                    or "\\" in name or not member.isfile()):
                raise ValueError("unsafe or unsupported archive member: " + name)
            path = "/".join(parts[1:])
            if path not in candidates or path in packed:
                raise ValueError("unexpected or duplicate archive member: " + path)
            data = archive.extractfile(member)
            if data is None:
                raise ValueError("unreadable archive member: " + path)
            contents = data.read()
            source = subprocess.check_output(
                ["git", "-C", str(repo), "cat-file", "blob", candidates[path]]
            )
            if contents != source:
                raise ValueError("archive bytes differ from Git: " + path)
            packed[path] = contents
    if not ROOT_FILES.issubset(packed) or not any(p.startswith("src/") for p in packed):
        raise ValueError("unsupported or incomplete package layout")

    if not stat.S_ISDIR(os.lstat(installed).st_mode):
        raise ValueError("installed package is not a directory")
    found = set()
    for root, dirs, files in os.walk(installed, followlinks=False):
        for name in dirs + files:
            entry = Path(root) / name
            rel = entry.relative_to(installed).as_posix()
            mode = os.lstat(entry).st_mode
            if stat.S_ISDIR(mode):
                if not any(path.startswith(rel + "/") for path in packed):
                    raise ValueError("unexpected installed directory: " + rel)
            elif stat.S_ISREG(mode):
                if rel not in packed or entry.read_bytes() != packed[rel]:
                    raise ValueError("unexpected or different installed file: " + rel)
                found.add(rel)
            else:
                raise ValueError("unsafe installed entry: " + rel)
    if found != packed.keys():
        raise ValueError("installed package inventory differs from archive")
    return set(packed)
