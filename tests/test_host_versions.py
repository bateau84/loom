import json
import re
import unittest
from pathlib import Path

from host_versions import HOST_VERSION, SDK_VERSION

ROOT = Path(__file__).resolve().parents[1]


class HostVersionIdentityTest(unittest.TestCase):
    @staticmethod
    def profiles():
        """The profiles of src/host-version.ts: {version: capabilities}."""
        source = (ROOT / "src/host-version.ts").read_text()
        found = re.findall(r'^  profile\(\{\n    version: "([^"]+)",.*?^    capabilities: \[([^\]]*)\]', source, re.S | re.M)
        return {version: re.findall(r'"([^"]+)"', capabilities) for version, capabilities in found}

    def test_harness_host_is_a_full_capability_profile_and_sdk_matches_package(self):
        profiles = self.profiles()
        self.assertIn(HOST_VERSION, profiles)
        self.assertEqual(
            sorted(profiles[HOST_VERSION]),
            sorted(["semantic-native-read", "request-local-routing"]),
        )
        # ADR-018 / ARS-026: the dashboard is gated by the placement reader's runtime contract, so no profile lists a dashboard capability.
        self.assertEqual([c for caps in profiles.values() for c in caps if c.startswith("dashboard-")], [])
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
