"""Structural contract for the real browser-provider CI lane.

Dependency-free (standard library only) so preflight can run it before pnpm
installs. It does not restate the whole workflow: it proves the lane invokes
the real, cache-disabled target unconditionally, keeps the real-service
prerequisites, never uploads fixture ownership/credentials, and is required
by deploy-gate.
"""

import re
from pathlib import Path
import unittest


WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "ci.yml"
JOB = "e2e-browser-providers"


def job_block(text: str, name: str) -> str:
    """Return one job's YAML block (from its 2-space header to the next one)."""
    header = re.search(rf"^  {re.escape(name)}:\s*$", text, re.MULTILINE)
    if header is None:
        raise AssertionError(f"ci.yml has no `{name}` job")
    start = header.end()
    following = re.search(r"^  [a-zA-Z0-9_-]+:\s*$", text[start:], re.MULTILINE)
    return text[start : start + following.start()] if following else text[start:]


class BrowserProviderLaneContractTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")
        cls.job = job_block(cls.workflow, JOB)
        cls.gate = job_block(cls.workflow, "deploy-gate")

    def test_lane_waits_for_preflight_and_build_under_the_e2e_policy(self) -> None:
        needs = re.search(r"^    needs:\s*\[([^\]]+)\]", self.job, re.MULTILINE)
        self.assertIsNotNone(needs, "the lane must declare needs")
        declared = {entry.strip() for entry in needs.group(1).split(",")}
        self.assertTrue({"preflight", "build"} <= declared, declared)
        self.assertIn("needs.preflight.outputs.e2e != 'false'", self.job)
        self.assertIn("if: ${{ !cancelled()", self.job)
        self.assertNotRegex(self.job, re.compile(r"^    if: .*always\(\)", re.MULTILINE))

    def test_full_mode_runs_the_real_target_unconditionally(self) -> None:
        self.assertIn(
            "pnpm nx run datatug-app:e2e-browser-providers --skip-nx-cache",
            self.job,
        )
        # An affected-empty run would go green without exercising Docker.
        self.assertNotIn("pnpm nx affected", self.job)
        # Retries and workers stay the lane's own (retries 0, one worker).
        for override in ("--retries", "--workers", "--repeat-each"):
            self.assertNotIn(override, self.job)
        self.assertNotIn("continue-on-error", self.job)
        self.assertIn("needs.preflight.outputs.mode == 'full'", self.job)

    def test_keeps_the_real_service_prerequisites(self) -> None:
        for required in (
            "actions/checkout@v7",
            "./.github/actions/block-demodb",
            "./.github/actions/private-core-artifact",
            "./.github/actions/pnpm",
            "tmp/github-checkouts",
            "./.github/actions/playwright-install",
            "docker compose version",
            "java-version: '25'",
        ):
            self.assertIn(required, self.job)
        install = re.search(
            r"uses: \./\.github/actions/playwright-install\n(?:.*\n)*?          browsers: ([^\n]+)",
            self.job,
        )
        self.assertIsNotNone(install, "the lane must install browsers through the shared action")
        self.assertEqual(install.group(1).strip(), "chromium")

    def test_metadata_only_change_reports_not_applicable(self) -> None:
        self.assertIn(
            "Verified SpecScore status-only change; application checks not applicable.",
            self.job,
        )
        self.assertIn("needs.preflight.outputs.mode == 'metadata-only'", self.job)

    def test_failed_upload_excludes_ownership_credentials_and_raw_logs(self) -> None:
        paths = re.findall(r"^\s+path:\s*(.+)$", self.job, re.MULTILINE)
        self.assertTrue(paths, "a failed run should leave debuggable evidence")
        for path in paths:
            self.assertNotIn("tmp/browser-providers", path)
            self.assertNotIn("ownership", path)
            self.assertNotIn("proxy", path)
        self.assertTrue(any(path.endswith("results/**/*.png") for path in paths), paths)
        self.assertIn("failure()", self.job)

    def test_deploy_gate_requires_the_lane_exact_success(self) -> None:
        needs = re.search(r"^    needs:\n((?:      - .+\n)+)", self.gate, re.MULTILINE)
        self.assertIsNotNone(needs, "deploy-gate must list its needs")
        self.assertIn(f"      - {JOB}\n", needs.group(1))

        loop = re.search(r"for lane in ([^;]+); do", self.gate)
        self.assertIsNotNone(loop, "deploy-gate must check each lane result")
        self.assertIn(JOB, loop.group(1).split())

        gate_step = self.gate[loop.start() :]
        self.assertIn("--arg l \"$lane\"", gate_step)
        self.assertIn(".[$l].result", gate_step)
        self.assertIn("== success", gate_step)


if __name__ == "__main__":
    unittest.main()
