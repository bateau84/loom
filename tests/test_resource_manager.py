"""Deterministic accounting controls. No manager or delegated cgroups needed."""
import importlib.util
import multiprocessing
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("loom_pool", Path(__file__).parents[1] / "src/resource_manager.py")
manager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(manager)
POLICY = dict(cpu=4, memory="4GiB", defaults=dict(cpu=1, memory="1GiB", duration="1h"),
              startGrace="30s", allowUnlimited=True, allowExclusive=True)


class Units:
    def __init__(self):
        self.running = set()

    def ensure(self, key, amount):
        return "/pool/" + key

    def populated(self, row):
        return row["id"] in self.running

    def stop(self, key):
        self.running.discard(key)


def race(root, owner, gate, results, key):
    pool = manager.Pool(root, Units())
    gate.wait(timeout=10)
    results.put(pool.operate("reserve", key, owner, POLICY, dict(capacity="all", wait=False))["state"])


class SliceLimits(unittest.TestCase):
    def test_zero_swap_requested_and_verified_for_new_and_existing_slices(self):
        linux = manager.Linux("loomtest")
        for key in ("", "booking"):
            name = linux.name(key)
            with self.subTest(key=key), tempfile.TemporaryDirectory() as tmp, \
                    patch.object(manager, "Path", return_value=Path(tmp)), \
                    patch.object(manager.subprocess, "run") as active, \
                    patch.object(manager, "command", return_value="/" + name) as command:
                root = Path(tmp)
                (root / "cpu.max").write_text("100000 100000")
                (root / "memory.max").write_text(str(256 << 20))
                (root / "memory.swap.max").write_text("0")
                active.return_value.returncode = 1
                self.assertEqual(linux.ensure(key, [1, 256]), tmp)
                self.assertEqual(command.call_args_list[0].args[-13:], (
                    name, "fail", "3", "CPUQuotaPerSecUSec", "t", "1000000",
                    "MemoryMax", "t", str(256 << 20), "MemorySwapMax", "t", "0", "0"))
                active.return_value.returncode = 0
                for value in ("max", "1024", None):
                    if value is None:
                        (root / "memory.swap.max").unlink()
                    else:
                        (root / "memory.swap.max").write_text(value)
                    with self.assertRaisesRegex(ValueError, "swap"):
                        linux.ensure(key, [1, 256])


class Reservations(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.units = Units()
        self.pool = manager.Pool(Path(tmp.name), self.units)
        self.owner = manager.identity(os.getpid())
        clock = patch.object(manager, "clock", return_value=100)
        self.clock = clock.start()
        self.addCleanup(clock.stop)

    def op(self, operation, key="", **args):
        return self.pool.operate(operation, key, self.owner, POLICY, args)

    def test_atomic_last_slot(self):
        ctx = multiprocessing.get_context("spawn")
        gate, results = ctx.Barrier(2), ctx.Queue()
        workers = [ctx.Process(target=race, args=(self.pool.root, self.owner, gate, results, key))
                   for key in ("one", "two")]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join(timeout=15)
            self.assertEqual(worker.exitcode, 0)
        self.assertEqual(sorted(results.get(timeout=2) for _ in workers), ["busy", "granted"])

    def test_fifo_and_no_bypass(self):
        self.op("reserve", "small", capacity="auto")
        self.assertEqual(self.op("reserve", "whole", capacity="all")["position"], 1)
        self.assertEqual(self.op("reserve", "later", capacity="auto")["position"], 2)
        self.op("release", "small")
        self.assertEqual(self.op("claim", "later")["state"], "waiting")
        self.assertEqual(self.op("claim", "whole")["state"], "granted")
        self.assertEqual(self.op("inspect")["free"], [0, 0])
        self.op("cancel", "later")
        self.assertEqual(self.op("claim", "later")["state"], "closed")

    def test_wait_deadline_and_grant_duration(self):
        self.op("reserve", "owner", capacity="all")
        self.op("reserve", "short", capacity="auto", wait_timeout="2s")
        self.op("reserve", "later", capacity="auto", duration="1m")
        self.clock.return_value += 10
        self.assertEqual(self.op("claim", "short")["state"], "closed")
        self.op("release", "owner")
        self.assertEqual(self.op("claim", "later")["remaining_seconds"], 60)
        self.clock.return_value += 31
        self.assertEqual(self.op("inspect")["free"], [4, 4096])

    def test_dimensions_and_policy(self):
        for args in [dict(cpu=5, memory="1GiB"), dict(cpu=1, memory="5GiB"),
                     dict(cpu=True, memory="1GiB"), dict(capacity="auto", cpu=1),
                     dict(capacity="auto", duration="0m")]:
            with self.assertRaises(ValueError):
                self.op("reserve", "bad", **args)
        self.op("reserve", "memory", cpu=1, memory="4GiB")
        self.assertEqual(self.op("reserve", "cpu", capacity="auto", wait=False)["state"], "busy")
        with self.assertRaises(ValueError):
            self.pool.operate("reserve", "other", self.owner, dict(POLICY, cpu=8), dict(capacity="auto"))
        with self.assertRaises(ValueError):
            self.pool.operate("release", "memory", [0, "other"], POLICY, {})

    def test_exclusive_rule_covers_equivalent_quantities(self):
        policy = dict(POLICY, allowExclusive=False, defaults=dict(cpu=4, memory="4096MiB", duration="30m"))
        for mode in (dict(capacity="all"), dict(capacity="auto"), dict(cpu=4, memory="4096MiB")):
            with self.assertRaisesRegex(ValueError, "Exclusive use disabled"):
                manager.request(policy, mode)

    def test_conflicting_global_rules_and_independent_project_defaults(self):
        self.op("reserve", "first", capacity="auto")
        for change in (dict(allowExclusive=False), dict(allowUnlimited=False), dict(startGrace="1m")):
            with self.assertRaisesRegex(ValueError, "policy conflict"):
                self.pool.operate("reserve", "other", self.owner, dict(POLICY, **change), dict(capacity="auto"))
        local = dict(POLICY, defaults=dict(cpu=2, memory="512MiB", duration="10m"))
        result = self.pool.operate("reserve", "second", self.owner, local, dict(capacity="auto"))
        self.assertEqual((result["cpu"], result["memoryMiB"]), (2, 512))

    def active(self, duration):
        self.op("reserve", "a", capacity="all", duration=duration)
        with self.pool.locked() as rows:
            rows[0]["state"] = "active"
        self.units.running.add("a")
        self.clock.return_value += 4000

    def test_drain_and_repeated_release(self):
        self.active("unlimited")
        self.assertEqual(self.op("release", "a")["state"], "draining")
        self.assertEqual(self.op("inspect")["free"], [0, 0])
        self.units.running.clear()
        for _ in range(2):
            self.assertEqual(self.op("release", "a")["state"], "released")
        self.assertEqual(self.op("inspect")["free"], [4, 4096])

    def test_expiry_and_dead_owner_stop_work(self):
        self.active("1h")
        self.assertEqual(self.op("status", "a")["state"], "closed")
        self.active("unlimited")
        with self.pool.locked() as rows:
            rows[0]["owner"][1] = "stale-pid-generation"
        self.assertEqual(self.op("inspect")["free"], [4, 4096])
        self.assertFalse(self.units.running)

    def test_starting_claim_prevents_reuse(self):
        self.op("reserve", "a", capacity="all")
        with self.pool.locked() as rows:
            rows[0]["launchers"] = [self.owner]
        self.op("cancel", "a")
        self.assertEqual(self.op("inspect")["free"], [0, 0])
        with self.assertRaises(ValueError):
            self.pool.launch("a", "unused", [], False)
