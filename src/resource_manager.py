#!/usr/bin/python3 -I
"""Loom Linux reservation coordinator and native shell launcher."""
from contextlib import contextmanager, closing
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import sys
import time


def require(test, reason):
    if not test:
        raise ValueError(reason)


def interval(value):
    match = re.fullmatch(r"([1-9][0-9]{0,7})([smh])", str(value))
    require(match, "Use a positive duration such as 30m or 1h")
    return int(match[1]) * {"s": 1, "m": 60, "h": 3600}[match[2]]


def size(spec):
    cpu = spec.get("cpu")
    mem = re.fullmatch(r"([1-9][0-9]{0,7})(MiB|GiB)", str(spec.get("memory")))
    require(type(cpu) is int and 0 < cpu <= 100000 and mem, "Use positive whole CPUs and MiB or GiB")
    return [cpu, int(mem[1]) * (1024 if mem[2] == "GiB" else 1)]


def request(policy, args):
    capacity = args.get("capacity")
    require(not (capacity and ("cpu" in args or "memory" in args)), "Choose one allocation mode")
    if capacity == "all":
        amount = size(policy)
    elif capacity == "auto":
        amount = size(policy["defaults"])
    else:
        require(capacity is None, "Unknown capacity")
        amount = size(args)
    require(all(a <= b for a, b in zip(amount, size(policy))), f"Exceeds pool {size(policy)} (CPU, MiB)")
    if amount == size(policy):
        require(policy.get("allowExclusive") is True, "Exclusive use disabled")
    duration = args.get("duration", policy["defaults"]["duration"])
    if duration == "unlimited":
        require(policy.get("allowUnlimited") is True, "Unlimited use disabled")
        seconds = None
    else:
        seconds = interval(duration)
    timeout = interval(args["wait_timeout"]) if "wait_timeout" in args else None
    require(type(args.get("wait", True)) is bool, "Invalid wait option")
    return amount, seconds, timeout


def identity(pid):
    try:
        fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
        return None if fields[0] == "Z" else [pid, fields[19]]
    except (FileNotFoundError, ProcessLookupError):
        return None


def alive(key):
    return key and identity(key[0]) == key


def clock():
    return time.clock_gettime(time.CLOCK_BOOTTIME)


def command(*argv):
    env = dict(os.environ, XDG_RUNTIME_DIR=f"/run/user/{os.getuid()}")
    return subprocess.check_output(argv, text=True, timeout=8, env=env).strip()


class Linux:
    def __init__(self, prefix):
        self.prefix = prefix

    def name(self, key):
        return self.prefix + ("-" + key if key else "") + ".slice"

    def ensure(self, key, amount):
        name = self.name(key)
        if subprocess.run(["systemctl", "--user", "is-active", "--quiet", name], timeout=5,
                          env=dict(os.environ, XDG_RUNTIME_DIR=f"/run/user/{os.getuid()}")).returncode:
            command("busctl", "--user", "call", "org.freedesktop.systemd1",
                    "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager",
                    "StartTransientUnit", "ssa(sv)a(sa(sv))", name, "fail", "3",
                    "CPUQuotaPerSecUSec", "t", str(amount[0] * 1000000),
                    "MemoryMax", "t", str(amount[1] << 20),
                    "MemorySwapMax", "t", "0", "0")
        for _ in range(50):
            group = command("systemctl", "--user", "show", "-p", "ControlGroup", "--value", name)
            if group.endswith("/" + name):
                path = Path("/sys/fs/cgroup" + group)
                if (path / "memory.max").exists() and (path / "cpu.max").exists():
                    quota, period = (path / "cpu.max").read_text().split()
                    require(quota == str(amount[0] * int(period)) and
                            (path / "memory.max").read_text().strip() == str(amount[1] << 20),
                            "Effective CPU or memory limits differ from policy")
                    # A pre-existing slice can predate swap enforcement. Never
                    # change a populated unit or grant under an unverified cap.
                    swap = path / "memory.swap.max"
                    require(swap.exists() and swap.read_text().strip() == "0",
                            "Require memory.swap.max=0 on pool and booking slices. Check delegation and drain old slices.")
                    return str(path)
            time.sleep(.02)
        raise RuntimeError("Missing delegated cgroup v2 CPU or memory controller")

    def populated(self, row):
        try:
            return "populated 1" in (Path(row["path"]) / "cgroup.events").read_text()
        except FileNotFoundError:
            return False

    def stop(self, key):
        name = self.name(key)
        # An absent unit is already stopped. Manager errors must remain visible.
        state = command("systemctl", "--user", "show", "-p", "ActiveState", "--value", name)
        if state != "inactive":
            command("systemctl", "--user", "stop", name)


class Pool:
    def __init__(self, root, linux):
        self.root, self.linux = root, linux

    @contextmanager
    def locked(self):
        self.root.mkdir(mode=0o700, exist_ok=True, parents=True)
        with closing(sqlite3.connect(self.root / "pool.sqlite", timeout=20)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS pool (id INTEGER PRIMARY KEY, data TEXT)")
            entry = db.execute("SELECT data FROM pool WHERE id=1").fetchone()
            rows = json.loads(entry[0]) if entry else []
            yield rows
            updated = json.dumps(rows)
            changed = not entry or updated != entry[0]
            if changed:
                db.execute("INSERT OR REPLACE INTO pool VALUES(1, ?)", (updated,))
        if changed:
            # Only signal after commit. An occasional missed signal is harmless.
            try:
                (self.root / "changed").touch()
            except OSError:
                pass

    def reconcile(self, rows, now):
        for row in rows[:]:
            orphan = not alive(row["owner"])
            if row["state"] == "waiting":
                if orphan or (row["until"] and now >= row["until"]):
                    rows.remove(row)
                continue
            expired = row["until"] and now >= row["until"]
            missed = row["state"] == "granted" and now >= row["start_by"]
            if orphan or expired or missed:
                row["state"] = "stopping"
            row["launchers"] = [p for p in row["launchers"] if alive(p)]
            if row["state"] not in ("draining", "stopping"):
                continue
            # A launcher may have claimed admission but not entered systemd yet.
            # The in-scope check rejects a closed booking before running the shell.
            populated = self.linux.populated(row)
            if row["state"] == "stopping" and populated:
                self.linux.stop(row["id"])
            elif not row["launchers"] and not populated:
                self.linux.stop(row["id"])
            if not row["launchers"] and not self.linux.populated(row):
                rows.remove(row)

    def operate(self, op, key, owner, policy, args):
        limit = size(policy)
        grace = interval(policy.get("startGrace", "2m"))
        rules = [policy.get("allowExclusive") is True, policy.get("allowUnlimited") is True, grace]
        with self.locked() as rows:
            now = clock()
            self.reconcile(rows, now)
            current = next((r for r in rows if r["id"] == key), None)
            if current:
                require(current["owner"] == owner, "Booking belongs to another instance")
            if op in ("release", "cancel"):
                if current and current["state"] == "waiting":
                    rows.remove(current)
                elif current:
                    if current["state"] != "stopping":
                        current["state"] = "draining" if op == "release" else "stopping"
                    self.reconcile(rows, now)
                return {"state": current["state"] if current in rows else "released"}
            if op == "sweep":
                return {"live": [r["id"] for r in rows if r["owner"] == owner]}
            free = limit.copy()
            waiting = []
            for row in rows:
                if row["state"] == "waiting":
                    waiting.append(row)
                else:
                    free = [a - b for a, b in zip(free, row["amount"])]
            if op in ("inspect", "reserve"):
                require(all(r["limit"] == limit and r.get("rules") == rules for r in rows),
                        "Pool policy conflict across OpenCode hosts")
            if op == "inspect":
                self.linux.ensure("", limit)
                return {"capacity": limit, "free": free, "units": ["CPU", "MiB"],
                        "waiting": len(waiting), "defaults": policy["defaults"],
                        "exclusive": policy.get("allowExclusive") is True,
                        "unlimited": policy.get("allowUnlimited") is True}
            if op == "reserve" and not current:
                amount, duration, timeout = request(policy, args)
                require(owner and alive(owner), "Missing host")
                if not args.get("wait", True) and (waiting or any(a > b for a, b in zip(amount, free))):
                    return {"state": "busy"}
                self.linux.ensure("", limit)
                current = dict(id=key, owner=owner, state="waiting", limit=limit, rules=rules, amount=amount,
                               duration=duration, until=now + timeout if timeout else None, launchers=[])
                rows.append(current)
                waiting.append(current)
            if current is None:
                return {"state": "closed" if key else "idle"}
            if op in ("reserve", "claim") and waiting and waiting[0] is current and all(
                    a <= b for a, b in zip(current["amount"], free)):
                require(current["limit"] == limit, "Pool budget changed")
                parent = self.linux.ensure("", limit)
                path = self.linux.ensure(key, current["amount"])
                require(Path(path).parent == Path(parent), "Booking outside user pool")
                now = clock()
                if current["until"] and now >= current["until"]:
                    self.linux.stop(key)
                    rows.remove(current)
                    return {"state": "closed"}
                current.update(state="granted", path=path, start_by=now + grace,
                               until=now + current["duration"] if current["duration"] else None)
            result = dict(state=current["state"], cpu=current["amount"][0], memoryMiB=current["amount"][1],
                          remaining_seconds=max(0, current["until"] - now) if current["until"] else None)
            if current in waiting and current["state"] == "waiting":
                result["position"] = waiting.index(current) + 1
                result["reason"] = "earlier waiter" if result["position"] > 1 else "capacity"
            if current["state"] in ("active", "draining", "stopping"):
                result["running"] = bool(current["launchers"]) or self.linux.populated(current)
            if current["state"] == "granted":
                result["start_within_seconds"] = max(0, current["start_by"] - now)
            return result

    def launch(self, key, shell, argv, inside):
        with self.locked() as rows:
            row = next((r for r in rows if r["id"] == key), None)
            require(row and row["state"] in ("granted", "active") and alive(row["owner"]),
                    "No live reservation. Inspect status and release before retrying")
            if inside:
                group = Path("/proc/self/cgroup").read_text().strip()
                require(group.startswith("0::" + row["path"].removeprefix("/sys/fs/cgroup") + "/"),
                        "Incorrect execution cgroup")
            else:
                self.linux.ensure("", row["limit"])
                require(self.linux.ensure(key, row["amount"]) == row["path"], "Booking moved")
            now = clock()
            require(row["state"] == "active" or now < row["start_by"], "Start grace expired")
            remaining = row["until"] - now if row["until"] else None
            require(remaining is None or remaining > 0, "Reservation expired")
            if inside:
                row["state"] = "active"
            else:
                row["launchers"].append(identity(os.getpid()))
        if inside:
            for variable in ("LOOM_RESOURCE_ROOT", "LOOM_RESOURCE_ID", "LOOM_RESOURCE_SHELL",
                             "LOOM_RESOURCE_INSIDE", "LOOM_RESOURCE_PREFIX"):
                os.environ.pop(variable, None)
            os.execvp(shell, [shell, *argv])
        options = ["systemd-run", "--user", "--quiet", "--scope", "--expand-environment=no",
                   "--slice=" + self.linux.name(key), "--unit=loomrun" + secrets.token_hex(12) + ".scope"]
        if remaining is not None:
            options.extend(["-p", f"RuntimeMaxSec={remaining:.6f}s"])
        os.environ["LOOM_RESOURCE_INSIDE"] = "1"
        # Isolated OpenCode hosts may have a private runtime directory.
        private = os.environ.get("XDG_RUNTIME_DIR")
        restore = ["env", "XDG_RUNTIME_DIR=" + private] if private else ["env", "-u", "XDG_RUNTIME_DIR"]
        os.environ["XDG_RUNTIME_DIR"] = f"/run/user/{os.getuid()}"
        os.execvp("systemd-run", [*options, "--", *restore, os.path.abspath(__file__), *argv])


def main():
    root = Path(os.environ["LOOM_RESOURCE_ROOT"])
    pool = Pool(root, Linux(os.environ["LOOM_RESOURCE_PREFIX"]))
    if "LOOM_RESOURCE_SHELL" in os.environ:
        pool.launch(os.environ["LOOM_RESOURCE_ID"], os.environ["LOOM_RESOURCE_SHELL"],
                    sys.argv[1:], os.environ.get("LOOM_RESOURCE_INSIDE") == "1")
    else:
        os.environ["XDG_RUNTIME_DIR"] = f"/run/user/{os.getuid()}"
        data = json.load(sys.stdin)
        owner = identity(os.getppid())
        result = pool.operate(data["op"], data["id"], owner, data["policy"], data["args"])
        print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.exit(f"Loom resource operation failed: {exc}")
