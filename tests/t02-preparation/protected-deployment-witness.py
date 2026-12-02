"""Disposable Linux qualification only, not a production launcher.
A trusted controller admits exactly the pinned backup/promote/restore program
to a private mount, drops privilege and disables ptrace-style proc access.
Another process with the same unprivileged UID is outside that mount.
"""
import ctypes
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile

UID = 62002
GID = 62002

def drop():
    os.setgroups([])
    os.setgid(GID)
    os.setuid(UID)
    os.umask(0o077)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(4, 0, 0, 0, 0) != 0:  # PR_SET_DUMPABLE
        raise OSError(ctypes.get_errno(), "Cannot protect admitted process descriptors")

def admitted(tool, mount, source, recovery, scope, flags):
    spec = importlib.util.spec_from_file_location("qualified_state_owner", tool)
    owner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(owner)
    subprocess.run(["mount", "-t", "tmpfs", "-o", "mode=0700,nodev,nosuid", "tmpfs", mount], check=True)
    root = Path(mount)
    for name in ("source", "active", "restore"):
        (root / name).mkdir(mode=0o700)
    shutil.copytree(source, root / "source" / scope)
    shutil.copytree(recovery, root / "legacy")
    for path in (root, *root.rglob("*")):
        os.chown(path, UID, GID)
        if path.is_dir():
            path.chmod(0o700)
        else:
            path.chmod(0o600)
    drop()
    os.environ["LOOM_WRITERS_STOPPED"] = "yes"
    active = root / "active" / scope
    restored = root / "restore" / scope
    backup = root / "v3-backup"
    def run(args):
        sys.argv = [tool, *args, *flags]
        owner.main()
    run(["promote-v3", "--source-dir", str(root / "source" / scope), "--backup-dir", str(root / "legacy"), "--destination-dir", str(active)])
    run(["backup", "--source-dir", str(active), "--backup-dir", str(backup)])
    run(["restore", "--backup-dir", str(backup), "--destination-dir", str(restored)])
    # Use the actual restored bytes, not a substitute storage guard.
    original = restored / "ledger.sqlite"
    with sqlite3.connect(original.as_uri() + "?mode=ro", uri=True) as db:
        assert db.execute("PRAGMA user_version").fetchone() == (3,)
        assert db.execute("SELECT count(*) FROM ledger").fetchone()[0] > 0
    fd = os.open(original, os.O_RDONLY)
    try:
        print("ADMITTED " + json.dumps({"pid": os.getpid(), "fd": fd, "path": str(original), "uid": os.getuid()}), flush=True)
        assert sys.stdin.readline() == "checked\n"
    finally:
        os.close(fd)

def controller(tool, source, recovery, scope, flags):
    assert os.geteuid() == 0, "Requires disposable privileged runner"
    # Use an accessible empty host mountpoint, not the protected fixture's
    # parent permissions, as the negative control.
    with tempfile.TemporaryDirectory(prefix="loom-private-mount-") as temporary:
        outer = Path(temporary)
        outer.chmod(0o755)
        mount = outer / "storage"
        mount.mkdir(mode=0o755)
        child = subprocess.Popen(["unshare", "--mount", "--propagation", "private", sys.executable, __file__,
            "--admitted", tool, str(mount), source, recovery, scope, *flags],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        try:
            for line in child.stdout:
                print(line, end="", flush=True)
                if line.startswith("ADMITTED "):
                    marker = json.loads(line.removeprefix("ADMITTED "))
                    break
            else:
                raise RuntimeError("Admitted owner did not complete actual promotion and restore")
            assert marker["uid"] == UID
            original = Path(marker["path"])
            # The outer namespace has no underlying copy of these bytes.
            assert not original.exists()
            alias = outer / "alias.sqlite"
            alias.symlink_to(original)
            attacker = """
import os, sqlite3, subprocess, sys
assert os.getuid() == int(sys.argv[1])
pid, fd, path, alias = sys.argv[2:]
for source in (path, alias, '/proc/'+pid+'/root'+path, '/proc/'+pid+'/fd/'+fd):
 try:
  with open(source,'rb') as stream: stream.read(1)
 except (PermissionError, FileNotFoundError, NotADirectoryError): pass
 else: raise AssertionError('unadmitted same-UID process read protected source')
try:
 os.link(path, alias+'.hardlink')
except OSError: pass
else: raise AssertionError('unadmitted process created hardlink')
joined=subprocess.run(['nsenter','--mount','--target',pid,'--','true'],capture_output=True)
assert joined.returncode != 0, 'unadmitted process entered protected executable domain'
print('Same-UID direct, symlink, proc-root, descriptor and namespace-entry refusal')
"""
            result = subprocess.run(["setpriv", "--reuid", str(UID), "--regid", str(GID), "--clear-groups", sys.executable, "-c", attacker,
                str(UID), str(marker["pid"]), str(marker["fd"]), str(original), str(alias)], check=True, capture_output=True, text=True)
            print(result.stdout, end="")
            child.stdin.write("checked\n"); child.stdin.flush()
            assert child.wait(timeout=3) == 0
            assert not original.exists()
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()

if __name__ == "__main__":
    if sys.argv[1] == "--admitted":
        admitted(*sys.argv[2:7], sys.argv[7:])
    else:
        controller(*sys.argv[1:5], sys.argv[5:])
