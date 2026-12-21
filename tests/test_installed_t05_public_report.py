import json
import unittest

import installed_t05_journey as journey


class InstalledT05PublicReportTest(unittest.TestCase):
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
