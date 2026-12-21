import json
import os
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import installed_t05_journey as journey


class InstalledT05PublicReportTest(unittest.TestCase):
    def test_run_failure_after_first_host_boot_is_reported_as_fixture_setup(self):
        unsafe_values = (
            "private exception text",
            "/private/fixture/path",
            "private prompt body",
            "owner audit event payload",
        )
        original_error = RuntimeError(" ".join(unsafe_values))

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            output = root / "private-report"
            public_path = root / "public-report.json"
            args = SimpleNamespace(
                repository=root,
                report_directory=output,
                public_report=public_path,
                opencode=root / "opencode",
                plugin=root / "plugin",
                bun=root / "bun",
                t06_github=True,
                t07_document=False,
                t07_continuity=False,
            )

            class Host:
                def __init__(self, _opencode, _project, env, _output, _label):
                    if env.get("LOOM_T05_PROBE") == "1":
                        (Path(env["LOOM_T05_FIXTURE"]) / "location.json").touch()

                def get(self, _path, _label):
                    return json.dumps({"version": journey.HOST_VERSION})

                def wait_roster(self, *_args):
                    return []

                def close(self):
                    pass

            def isolated_environment(fixture_root):
                config_dir = fixture_root / "config"
                config_dir.mkdir()
                return {
                    "OPENCODE_CONFIG_DIR": str(config_dir),
                    "XDG_STATE_HOME": str(fixture_root / "state"),
                }

            def run_subprocess(command, **_kwargs):
                if command[0] == str(args.bun.resolve()):
                    raise original_error

            with (
                patch.object(journey, "verify_candidate", return_value={"checked": True}),
                patch.object(journey, "isolated_environment", side_effect=isolated_environment),
                patch.object(journey, "verify_host_version"),
                patch.object(journey, "PrivateHost", Host),
                patch.object(journey.subprocess, "check_output", return_value=journey.HOST_VERSION),
                patch.object(journey.subprocess, "run", side_effect=run_subprocess),
                patch.dict(os.environ, {"GH_TOKEN": "test-token"}),
            ):
                with self.assertRaises(RuntimeError) as raised:
                    journey.run(args)

            self.assertIs(raised.exception, original_error)
            public = json.loads(public_path.read_text())
            self.assertEqual(public["failure"]["stage"], "fixture_setup")
            self.assertEqual(public["verdict"], "FAIL")
            for value in unsafe_values:
                self.assertNotIn(value, json.dumps(public))
                self.assertNotIn(value, (output / "report.json").read_text())

    def test_failure_report_exposes_only_fixed_stage_and_safe_summary(self):
        unsafe_values = (
            "raw-owner-content",
            "/private/fixture/path",
            "private prompt body",
            "owner audit event payload",
        )
        public = journey.public_report(
            {
                "status": "UNPROVEN",
                "error": unsafe_values[0],
                "cases": [{"path": unsafe_values[1], "prompt": unsafe_values[2]}],
                "audit": unsafe_values[3],
            },
            "T06",
            True,
            stage="proof",
        )

        self.assertEqual(public["verdict"], "FAIL")
        self.assertEqual(public["failure"], {
            "stage": "proof",
            "summary": "A required journey proof check failed or did not complete.",
        })
        serialized = json.dumps(public)
        for value in unsafe_values:
            self.assertNotIn(value, serialized)

    def test_missing_github_token_names_only_the_fixed_prerequisite(self):
        public = journey.public_report(
            {"status": "UNPROVEN"},
            "T07",
            True,
            stage="prerequisite_check",
            missing_prerequisite="scoped_read_only_github_token",
        )

        self.assertEqual(public["failure"], {
            "stage": "prerequisite_check",
            "summary": "A required journey prerequisite is unavailable.",
            "missing_prerequisite": "scoped_read_only_github_token",
        })

    def test_unrecognized_stage_is_not_serialized(self):
        public = journey.public_report(
            {"status": "UNPROVEN"}, "T07.1", True, stage="owner data: secret"
        )

        self.assertEqual(public["failure"]["stage"], "unknown")
        self.assertNotIn("owner data", json.dumps(public))


if __name__ == "__main__":
    unittest.main()
