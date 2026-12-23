"""Exercise Linux placement independently of OpenCode. No persistent units or root."""
import concurrent.futures
import json
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import time


def run(*argv):
    return subprocess.check_output(argv, text=True, timeout=10).strip()


def main():
    for binary in ("systemd-run", "systemctl", "busctl", "bash"):
        if not shutil.which(binary):
            sys.exit("UNAVAILABLE: missing " + binary)
    if not Path("/sys/fs/cgroup/cgroup.controllers").is_file():
        sys.exit("UNAVAILABLE: cgroup v2 required")
    pool = "loomprobe" + secrets.token_hex(6)
    booking = pool + "-job"
    started = []
    try:
        for name, cpus, mib in [(pool, 2, 512), (booking, 1, 256)]:
            unit = name + ".slice"
            run("busctl", "--user", "call", "org.freedesktop.systemd1",
                "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager",
                "StartTransientUnit", "ssa(sv)a(sa(sv))", unit, "fail", "2",
                "CPUQuotaPerSecUSec", "t", str(cpus * 1000000),
                "MemoryMax", "t", str(mib << 20), "0")
            started.append(unit)
            for _ in range(100):
                cg = run("systemctl", "--user", "show", "-p", "ControlGroup", "--value", unit)
                if cg.endswith("/" + unit):
                    directory = Path("/sys/fs/cgroup" + cg)
                    if (directory / "cpu.max").exists() and (directory / "memory.max").exists():
                        quota, period = (directory / "cpu.max").read_text().split()
                        memory = (directory / "memory.max").read_text().strip()
                        if quota == str(cpus * int(period)) and memory == str(mib << 20):
                            break
                time.sleep(.02)
            else:
                raise RuntimeError("Effective limits missing for " + unit)
        with tempfile.TemporaryDirectory() as temp:
            def scope(i):
                name = pool + str(i) + ".scope"
                command = r'''cat /proc/self/cgroup
printf '%s\n' '$HOME' "$PWD"
touch "$1"
for n in {1..100}; do test -f "$2" && exit 23; sleep .02; done
exit 99'''
                result = subprocess.run(["systemd-run", "--user", "--scope", "--quiet",
                    "--slice=" + booking + ".slice", "--unit=" + name,
                    "--expand-environment=no", "-p", "RuntimeMaxSec=8s", "--",
                    "bash", "--noprofile", "--norc", "-c", command, "probe", str(i), str(1-i)],
                    cwd=temp, capture_output=True, text=True, timeout=12)
                lines = result.stdout.splitlines()
                if (result.returncode != 23 or result.stderr or len(lines) != 3
                        or not lines[0].endswith(cg + "/" + name)
                        or lines[1:] != ["$HOME", str(Path(temp).resolve())]):
                    raise RuntimeError(str(result))
                return lines[0]
            with concurrent.futures.ThreadPoolExecutor(2) as executor:
                paths = list(executor.map(scope, (0, 1)))
    finally:
        for unit in reversed(started):
            run("systemctl", "--user", "stop", unit)
    print(json.dumps({"systemd": "PASS", "scopes": paths, "limits": "pool 2/512MiB, job 1/256MiB"}))


if __name__ == "__main__":
    main()
