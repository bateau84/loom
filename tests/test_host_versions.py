import json
import re
import unittest
from pathlib import Path

from host_versions import HOST_VERSION, SDK_VERSION

ROOT = Path(__file__).resolve().parents[1]


class HostVersionIdentityTest(unittest.TestCase):
    def test_harness_host_matches_the_runtime_gate_and_sdk_matches_package(self):
        gate = re.search(r'QUALIFIED_OPENCODE_HOST = "([^"]+)"', (ROOT / "src/host-version.ts").read_text())
        self.assertEqual(gate.group(1), HOST_VERSION)
        package = json.loads((ROOT / "package.json").read_text())
        self.assertEqual(package["dependencies"]["@opencode/plugin"], SDK_VERSION)

    def test_every_workflow_installs_only_the_qualified_cli(self):
        # Sole exception: the isolated 2.2.6 legacy recovery-scanner control.
        legacy = {("installed-host.yml", "2.2.6")}
        for workflow in (ROOT / ".github/workflows").glob("*.yml"):
            for pinned in re.findall(r"@opencode/cli@([0-9][^\s\"']*)", workflow.read_text()):
                if (workflow.name, pinned) not in legacy:
                    self.assertEqual(pinned, HOST_VERSION, workflow.name)
        self.assertIn("loom-recovery-legacy-host", (ROOT / ".github/workflows/installed-host.yml").read_text())


if __name__ == "__main__":
    unittest.main()
