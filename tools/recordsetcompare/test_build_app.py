"""Every deployment rebuild must enforce the same browser boundary as CI."""
import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

MODULE_PATH = Path(__file__).with_name("build_app.py")
SPEC = importlib.util.spec_from_file_location("build_app_under_test", MODULE_PATH)
build_app = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_app)


class BuildAppBoundary(unittest.TestCase):
    def run_commands(self, codes):
        with patch.object(build_app.subprocess, "run", side_effect=[
            subprocess.CompletedProcess([], code) for code in codes
        ]) as run:
            result = build_app.main()
        return result, [call.args[0] for call in run.call_args_list]

    def test_build_failure_cannot_reach_verification(self):
        result, commands = self.run_commands([7])
        self.assertEqual(result, 7)
        self.assertEqual(len(commands), 1)
        self.assertIn("--stats-json", commands[0])

    def test_boundary_failure_stops_deployment_verification(self):
        result, commands = self.run_commands([0, 9])
        self.assertEqual(result, 9)
        self.assertEqual(len(commands), 2)
        self.assertEqual(commands[1], [
            "node", "tools/check-browser-provider-bundles.mjs",
            "dist/apps/datatug-app/browser-stats.json",
        ])

    def test_success_keeps_exact_recordset_asset_verification(self):
        result, commands = self.run_commands([0, 0, 0])
        self.assertEqual(result, 0)
        self.assertEqual(len(commands), 3)
        self.assertEqual(commands[2][1:], [
            "tools/recordsetcompare/consume.py", "verify-dist",
        ])

    def test_asset_verification_failure_still_propagates(self):
        result, _ = self.run_commands([0, 0, 4])
        self.assertEqual(result, 4)


if __name__ == "__main__":
    unittest.main()
