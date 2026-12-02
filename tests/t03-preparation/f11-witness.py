"""Controlled synthetic F11 witness, never a deployment launcher.

Reuse the T02 private-mount/separate-identity exclusion mechanism. The
trusted controller prepares a real stopped paired v3 copy. The pinned
Bun writer becomes non-dumpable before the mount/files are handed to its
UID. Only that test executable is admitted; same-UID negative processes
run outside the mount. No production data or credentials are used.
"""
import json
import os
from pathlib import Path
import stat
import shutil
import subprocess
import sys
import tempfile

UID = GID = 62002

def read_marker(child, prefix):
    for line in child.stdout:
        print(line, end="", flush=True)
        if line.startswith(prefix):
            return line.removeprefix(prefix).strip()
    raise RuntimeError("Admitted process did not emit " + prefix)

def drop():
    os.setgroups([])
    os.setgid(GID)
    os.setuid(UID)
    os.umask(0o077)

def admitted(bun, repo, mount):
    subprocess.run(["mount", "-t", "tmpfs", "-o", "mode=0700,nodev,nosuid", "tmpfs", mount], check=True)
    root = Path(mount)
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": mount, "TMPDIR": mount,
           "NO_COLOR": "1", "FORCE_COLOR": "0"}
    prep = subprocess.run([bun, "tests/t03-preparation/prepare-f11.ts"], cwd=repo, env=env,
                          check=True, capture_output=True, text=True)
    print(prep.stdout, end="", flush=True)
    manifest = Path(next(line.removeprefix("PREPARED ") for line in prep.stdout.splitlines() if line.startswith("PREPARED ")))
    assert manifest.is_relative_to(root) and manifest.is_file()
    assert root.stat().st_uid == 0 and stat.S_IMODE(root.stat().st_mode) == 0o700
    env["LOOM_T03_F11_FIXTURE"] = str(manifest)
    child = subprocess.Popen([bun, "test", "tests/t03-preparation/f11-producer.test.ts"], cwd=repo,
                             env=env, preexec_fn=drop, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, text=True, bufsize=1)
    try:
        ready = json.loads(read_marker(child, "WRITER_READY "))
        assert ready["pid"] == child.pid and ready["uid"] == UID
        # The writer could not access any protected copy before the ready
        # handshake. It has now set and checked PR_SET_DUMPABLE=0.
        for path in root.rglob("*"):
            info = path.lstat()
            assert stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)
            os.chown(path, UID, GID)
            path.chmod(0o700 if path.is_dir() else 0o600)
        os.chown(root, UID, GID)
        child.stdin.write("go\n"); child.stdin.flush()
        marker = json.loads(read_marker(child, "F11_ADMITTED "))
        assert marker["pid"] == child.pid and marker["uid"] == UID
        assert Path(marker["path"]).is_relative_to(root)
        assert sys.stdin.readline() == "checked\n"
        child.stdin.write("checked\n"); child.stdin.flush()
        read_marker(child, "F11_WRITER_VERIFIED")
        for line in child.stdout:
            print(line, end="", flush=True)
        assert child.wait(timeout=10) == 0
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()

def controller(bun, repo):
    assert os.geteuid() == 0, "Requires the disposable isolated privileged runner"
    with tempfile.TemporaryDirectory(prefix="loom-t03-private-mount-") as outer:
        root = Path(outer);root.chmod(0o755)
        mount = root / "storage";mount.mkdir(mode=0o755)
        # The runner's home is not traversable by the dedicated UID. Stage
        # only test code and pinned dependencies, never credentials or state.
        # Keep the staging tree root-owned and non-writable by the test UID.
        staged = root / "program";staged.mkdir()
        for relative in ("src", "tests/helpers", "tests/t03-preparation", "node_modules", "tools"):
            dest = staged / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(Path(repo) / relative, dest)
        for relative in ("server.ts", "package.json"):
            shutil.copy2(Path(repo) / relative, staged / relative)
        executable = staged / "bun"
        shutil.copyfile(bun, executable)
        for path in staged.rglob("*"):
            path.chmod(0o755 if path.is_dir() else 0o644)
        staged.chmod(0o755)
        executable.chmod(0o755)
        child = subprocess.Popen(["unshare", "--mount", "--propagation", "private", sys.executable,
                                  __file__, "--admitted", str(executable), str(staged), str(mount)],
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                 text=True, bufsize=1)
        try:
            marker = json.loads(read_marker(child, "F11_ADMITTED "))
            assert marker["uid"] == UID
            original = Path(marker["path"])
            assert not original.exists()
            alias = root / "alias.sqlite";alias.symlink_to(original)
            outsider = """
import os, sqlite3, subprocess, sys
assert os.getuid() == int(sys.argv[1])
pid, fd, path, alias = sys.argv[2:]
for candidate in (path, alias, '/proc/'+pid+'/root'+path, '/proc/'+pid+'/fd/'+fd):
    try:
        with open(candidate, 'rb') as stream: stream.read(1)
    except (PermissionError, FileNotFoundError, NotADirectoryError): pass
    else: raise AssertionError('unadmitted same-UID process read protected original')
    try:
        db = sqlite3.connect('file:'+candidate+'?mode=ro', uri=True)
        db.execute('SELECT data FROM ledger LIMIT 1').fetchone()
    except sqlite3.Error: pass
    else: raise AssertionError('unadmitted same-UID SQLite reader reached protected original')
try: os.link(path, alias+'.hardlink')
except OSError: pass
else: raise AssertionError('unadmitted process created a hardlink')
assert subprocess.run(['nsenter','--mount','--target',pid,'--','true'],capture_output=True).returncode != 0
print('F11 SAME-UID: direct, SQLite, symlink, proc-root, descriptor, hardlink and namespace-entry refusal')
"""
            result = subprocess.run(["setpriv", "--reuid", str(UID), "--regid", str(GID), "--clear-groups",
                                     sys.executable, "-c", outsider, str(UID), str(marker["pid"]), str(marker["fd"]),
                                     str(original), str(alias)], check=True, capture_output=True, text=True)
            print(result.stdout, end="", flush=True)
            child.stdin.write("checked\n"); child.stdin.flush()
            for line in child.stdout:
                print(line, end="", flush=True)
            assert child.wait(timeout=15) == 0
            assert not original.exists()
            print("F11 CONTROLLED WITNESS PASS: actual producer, writer disabled, exact bytes and exclusion retained")
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()

if __name__ == "__main__":
    if sys.argv[1] == "--admitted":
        admitted(*sys.argv[2:5])
    else:
        controller(*sys.argv[1:3])
