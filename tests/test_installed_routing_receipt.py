import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import installed_routing_acceptance as acceptance


class RoutingReceiptTests(unittest.TestCase):
    def receipt(self, output):
        report = json.loads((output / "report.json").read_text())
        return report, next(item for item in report["requirements"] if item["id"] == 12)

    def test_missing_artifact_does_not_pass(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            with self.assertRaises(Exception):
                acceptance.run(root / "cli", root, root / "plugin", root / "missing", root / "out", "1")
            report, requirement = self.receipt(root / "out")
            self.assertEqual(requirement["status"], "UNPROVEN")
            self.assertEqual(report["cases"], [])

    def test_wrong_host_does_not_pass(self):
        repo = Path(__file__).resolve().parents[1]
        with tempfile.TemporaryDirectory() as temp, \
             patch.object(acceptance, "installed_plugin_inventory", return_value={}), \
             patch.object(acceptance, "source_inventory", return_value={"runtime_sha256": "test"}), \
             patch.object(acceptance, "run_mutation_controls", return_value={}), \
             patch.object(acceptance.subprocess, "check_output", return_value="wrong-host"):
            output = Path(temp) / "out"
            with self.assertRaises(Exception):
                acceptance.run(Path("cli"), repo, Path("plugin"), Path("artifact"), output, "1")
            report, requirement = self.receipt(output)
            self.assertEqual(requirement["status"], "UNPROVEN")
            self.assertEqual(report["host_version_observed"], "wrong-host")
            self.assertEqual(report["cases"], [])

    def test_scenario_receipts_gate_requirement(self):
        repo = Path(__file__).resolve().parents[1]
        for fail_case in ("disabled-secondary", "disabled-tool-continuation", None):
            with self.subTest(fail_case=fail_case), tempfile.TemporaryDirectory() as temp, \
                 patch.object(acceptance, "installed_plugin_inventory", return_value={}), \
                 patch.object(acceptance, "source_inventory", return_value={"runtime_sha256": "test"}), \
                 patch.object(acceptance, "run_mutation_controls", return_value={}), \
                 patch.object(acceptance.subprocess, "check_output", return_value=acceptance.HOST_VERSION), \
                 patch.object(acceptance.subprocess, "run"), \
                 patch.object(acceptance, "run_quota_process_controls", return_value={}):
                def case(name, *args, **kwargs):
                    if name == fail_case:
                        raise RuntimeError("scenario failed")
                    return {"name": name, "status": "PASS"}

                output = Path(temp) / "out"
                with patch.object(acceptance, "run_case", side_effect=case):
                    if fail_case:
                        with self.assertRaisesRegex(RuntimeError, "scenario failed"):
                            acceptance.run(Path("cli"), repo, Path("plugin"), Path("artifact"), output, "1")
                    else:
                        acceptance.run(Path("cli"), repo, Path("plugin"), Path("artifact"), output, "1")
                _, requirement = self.receipt(output)
                self.assertEqual(requirement["status"], "UNPROVEN" if fail_case else "PASS")


if __name__ == "__main__":
    unittest.main()
