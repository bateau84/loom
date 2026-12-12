"""Controls for the recovery probe's public failure report."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import installed_experiment_recovery as recovery


ROOT = Path(__file__).resolve().parents[1]


class RecoveryPublicReportTests(unittest.TestCase):
    def test_raw_write_failure_after_completed_checks_is_not_public_pass(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            raw, public, config = root / "raw", root / "public.json", root / "config"
            config.mkdir()
            host = mock.Mock()
            host.get.return_value = '{"version":"2.2.6"}'
            original_write = Path.write_text

            def write_text(path, *args, **kwargs):
                if path == raw / "report.json":
                    raise OSError("PRIVATE_RAW_MARKER")
                return original_write(path, *args, **kwargs)

            first = {"status": "RECOVERY_REQUIRED", "active_native_entries": 1, "sessions": [
                {"session_id": "orphan", "native_entry": "present",
                 "recovery_blockers": ["assignment-history-unavailable"]},
                {"session_id": "withdrawn", "native_entry": "removed-tombstone", "control_eligible": False}]}
            second = {"status": "NO_ACTIVE_ENTRY_IN_SNAPSHOT", "active_native_entries": 0,
                      "sessions": [{"control_eligible": False}, {"control_eligible": False}]}
            with mock.patch.object(recovery.subprocess, "check_output", return_value="2.2.6"), \
                 mock.patch.object(recovery.subprocess, "run"), \
                 mock.patch.object(recovery, "isolated_environment", return_value={"OPENCODE_CONFIG_DIR": str(config)}), \
                 mock.patch.object(recovery, "PrivateHost", return_value=host), \
                 mock.patch.object(recovery, "create_session", side_effect=["control", "orphan", "withdrawn"]), \
                 mock.patch.object(recovery, "request", side_effect=[None, None, None, [], [{"key": recovery.scanner.ENTRY_KEY, "value": "DISPOSABLE_RECOVERY_MARKER"}], None]), \
                 mock.patch.object(recovery.scanner, "inventory", return_value={}), \
                 mock.patch.object(recovery.scanner, "inspect", side_effect=[first, second]), \
                 mock.patch.object(Path, "write_text", write_text):
                with self.assertRaisesRegex(OSError, "PRIVATE_RAW_MARKER"):
                    recovery.run(root / "host", raw, public)
            report = json.loads(public.read_text())
            self.assertEqual(report["status"], "UNPROVEN")
            self.assertTrue(all(value == "passed" for value in report["checks"].values()))
            self.assertNotIn("PRIVATE_", public.read_text())

    def test_finalizer_failures_still_write_bounded_public_report(self):
        for failure in ("close", "raw"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary)
                public = root / "public.json"
                raw = root / "raw"
                config = root / "config"
                config.mkdir()
                host = mock.Mock()
                host.get.return_value = '{"version":"2.2.6"}'
                if failure == "close":
                    host.close.side_effect = RuntimeError("PRIVATE_CLOSE_MARKER")
                original_write = Path.write_text

                def write_text(path, *args, **kwargs):
                    if failure == "raw" and path == raw / "report.json":
                        raise OSError("PRIVATE_RAW_MARKER")
                    return original_write(path, *args, **kwargs)

                with mock.patch.object(recovery.subprocess, "check_output", return_value="2.2.6"), \
                     mock.patch.object(recovery.subprocess, "run"), \
                     mock.patch.object(recovery, "isolated_environment", return_value={"OPENCODE_CONFIG_DIR": str(config)}), \
                     mock.patch.object(recovery, "PrivateHost", return_value=host), \
                     mock.patch.object(recovery, "create_session", side_effect=ValueError("PRIVATE_PROBE_MARKER")), \
                     mock.patch.object(Path, "write_text", write_text):
                    with self.assertRaisesRegex((RuntimeError, OSError), "PRIVATE_(CLOSE|RAW)_MARKER") as raised:
                        recovery.run(root / "host", raw, public)

                self.assertIsInstance(raised.exception.__context__, ValueError)
                report = json.loads(public.read_text())
                self.assertEqual(report["status"], "UNPROVEN")
                self.assertEqual(report["checks"]["host_version"], "passed")
                self.assertEqual(report["checks"]["setup"], "passed")
                self.assertEqual(report["checks"]["orphan_and_tombstone_before_restart"], "failed")
                self.assertNotIn("PRIVATE_", public.read_text())

    def test_rejected_host_version_is_not_reported_as_checked_host(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            host = root / "host"
            host.write_text("#!/bin/sh\nprintf 'PRIVATE_MARKER\\n'\n")
            host.chmod(0o700)
            public = root / "public.json"
            result = subprocess.run(
                [sys.executable, str(ROOT / "tests/installed_experiment_recovery.py"),
                 "--opencode", str(host), "--report-directory", str(root / "raw"),
                 "--public-report", str(public)],
                capture_output=True, text=True, env=os.environ.copy(), check=False,
            )
            self.assertNotEqual(result.returncode, 0)
            report = json.loads(public.read_text())
            self.assertIsNone(report["host"])
            self.assertEqual(report["status"], "UNPROVEN")
            self.assertEqual(report["checks"]["host_version"], "failed")
            self.assertEqual(report["checks"]["setup"], "skipped")
            self.assertNotIn("PRIVATE_MARKER", public.read_text())
            self.assertFalse((root / "raw").exists())


if __name__ == "__main__":
    unittest.main()
