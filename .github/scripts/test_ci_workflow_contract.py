"""Structural contract for the real browser-provider CI lane.

Dependency-free (standard library only) so preflight can run it before pnpm
installs. It does not restate the whole workflow: it proves the lane invokes
the real, cache-disabled target unconditionally, keeps the real-service
prerequisites, never uploads fixture ownership/credentials, and is required
by deploy-gate.
"""

import importlib.util
import json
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

    def test_lane_waits_for_preflight_under_the_e2e_policy(self) -> None:
        needs = re.search(r"^    needs:\s*\[([^\]]+)\]", self.job, re.MULTILINE)
        self.assertIsNotNone(needs, "the lane must declare needs")
        declared = {entry.strip() for entry in needs.group(1).split(",")}
        self.assertIn("preflight", declared)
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
            "Docs-only change or verdict reused from the pull request; application checks not applicable.",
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


class FiddleFeedbackLaneContractTest(unittest.TestCase):
    def test_routed_candidate_blocks_service_workers_but_pwa_acceptance_allows_them(self) -> None:
        root = WORKFLOW.parents[2]
        helper = (root / "apps/datatug-app/fiddle-e2e/feedback-acceptance.mjs").read_text()
        context = re.search(
            r"const context = await browser\.newContext\(\{(.*?)\n  \}\);",
            helper,
            re.DOTALL,
        )
        self.assertIsNotNone(context, "the routed candidate must create its own browser context")
        self.assertEqual(re.findall(r"serviceWorkers:\s*'([^']+)'", context.group(1)), ["block"])
        self.assertLess(context.end(), helper.index("await context.route('**/*'"))
        pwa = (root / "apps/querydock-app/playwright.pwa.config.ts").read_text()
        use = re.search(r"\n  use: \{(.*?)\n  \},", pwa, re.DOTALL)
        self.assertIsNotNone(use, "owning offline acceptance must configure its browser contexts")
        self.assertEqual(re.findall(r"serviceWorkers:\s*'([^']+)'", use.group(1)), ["allow"])

    def test_live_acceptance_reuses_the_real_production_bundle(self) -> None:
        job = job_block(WORKFLOW.read_text(encoding="utf-8"), "e2e-fiddle-feedback")
        self.assertIn("needs: [preflight, app-bundle-production, e2e-querydock]", job)
        self.assertIn("name: datatug-app-production", job)
        self.assertIn("path: dist/apps/datatug-app", job)
        self.assertNotIn("nx run datatug-app:build", job)
        self.assertNotIn("nx run querydock-app:build", job)
        self.assertIn("name: querydock-candidate-production", job)
        self.assertIn("path: dist/apps/querydock-deploy", job)
        self.assertIn("DATATUG_FIDDLE_FEEDBACK_LIVE: '1'", job)
        self.assertIn("for browser in chromium webkit", job)
        self.assertIn("run.mjs feedback.spec.ts", job)
        for flag in ("--workers=1", "--retries=0", "--forbid-only"):
            self.assertIn(flag, job)
        self.assertNotIn("continue-on-error", job)

    def test_skipped_acceptance_cannot_pass_the_release_gate(self) -> None:
        text = WORKFLOW.read_text(encoding="utf-8")
        job = job_block(text, "e2e-fiddle-feedback")
        self.assertIn("PLAYWRIGHT_JSON_OUTPUT_NAME", job)
        self.assertIn("stats['expected'] == 3", job)
        self.assertIn("counts == [2, 2, 3]", job)
        self.assertIn("('unexpected', 'flaky', 'skipped')", job)
        gate = job_block(text, "deploy-gate")
        self.assertIn("      - e2e-fiddle-feedback\n", gate)
        loop = re.search(r"for lane in ([^;]+); do", gate)
        self.assertIsNotNone(loop)
        self.assertIn("e2e-fiddle-feedback", loop.group(1).split())


class OneWorkflowOnMergeTest(unittest.TestCase):
    def test_only_ci_starts_from_a_merge_to_main(self) -> None:
        for path in WORKFLOW.parent.glob("*.yml"):
            text = path.read_text(encoding="utf-8")
            on_block = text[text.index("\non:\n") : text.index("\njobs:\n")]
            if path != WORKFLOW:
                self.assertNotIn("\n  push:", on_block, path.name)
                if "workflow_run:" in on_block:
                    self.assertIn("branches-ignore: [main]", on_block, path.name)


class VerifiedPushBaseTest(unittest.TestCase):
    def test_every_affected_base_is_an_ancestor_of_the_commit(self) -> None:
        # The default lookup takes the newest green run on main, so a re-run of an old commit could test an empty diff.
        text = WORKFLOW.read_text(encoding="utf-8")
        uses = text.count("uses: nrwl/nx-set-shas@v5")
        self.assertGreater(uses, 0)
        self.assertEqual(uses, text.count("uses: nrwl/nx-set-shas@v5\n        with:\n          lookup-strategy: per-commit\n"))

    def test_a_push_classifies_from_the_last_verified_push_not_its_parent(self) -> None:
        # From the parent, a docs commit on top of a failed one would go green untested, and the next merge would reuse it.
        self.assertIn('base="$(python3 .github/scripts/workflow-baseline.py ci)"; head="$GITHUB_SHA" ;;', WORKFLOW.read_text(encoding="utf-8"))


class StartupCpuGatesTest(unittest.TestCase):
    def test_a_failed_startup_step_fails_the_gate(self) -> None:
        # The only exception is decided in failingStatuses() and warns; the step itself must never be excused.
        text = WORKFLOW.read_text(encoding="utf-8")
        job = job_block(text, "e2e-app-gates")
        start = job.index("- name: Bounded development startup CPU evidence")
        step = job[start : job.index("\n      - name:", start)]
        self.assertIn("run: pnpm nx run datatug-app:e2e-startup-cpu ", step)
        self.assertNotIn("continue-on-error", step)
        self.assertNotIn("|| true", step)
        self.assertIsNone(re.search(r"^    continue-on-error:", job, re.MULTILINE))
        gate = job_block(text, "deploy-gate")
        self.assertIn("      - e2e-app-gates\n", gate)
        lanes = re.search(r"for lane in ([^;\n]+); do", gate)
        self.assertIsNotNone(lanes)
        self.assertIn("e2e-app-gates", lanes.group(1).split())
        self.assertIn('[[ "$result" == success || ( "$lane" == agent-links && "$result" == skipped ) ]]', gate)


class PathLanesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        spec = importlib.util.spec_from_file_location("ci_path_lanes", WORKFLOW.parents[1] / "scripts" / "ci-path-lanes.py")
        cls.lanes = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.lanes)

    def test_paths_select_their_lane_on_push(self) -> None:
        self.assertEqual(
            self.lanes.decide("push", "", ["landings/incidentius/src/a.ts", "libs/datatug/main/src/lib/ovdb/x.ts"]),
            {"adventureworks": True, "postgres_ovdb": True, "incidentius": True},
        )
        self.assertEqual(
            self.lanes.decide("push", "", ["README.md"]),
            {"adventureworks": False, "postgres_ovdb": False, "incidentius": False},
        )

    def test_a_pull_request_never_reaches_the_live_api_or_deploys(self) -> None:
        decided = self.lanes.decide("pull_request", "", None)
        self.assertEqual(decided, {"adventureworks": True, "postgres_ovdb": False, "incidentius": False})

    def test_an_unknown_push_diff_fails_open_and_manual_runs_pick_one_lane(self) -> None:
        self.assertTrue(self.lanes.decide("push", "", None)["incidentius"])
        self.assertEqual(
            self.lanes.decide("workflow_dispatch", "e2e-postgres-ovdb", []),
            {"adventureworks": False, "postgres_ovdb": True, "incidentius": False},
        )


class AccessDiscoveryContractTest(unittest.TestCase):
    def test_sensitive_access_journey_is_excluded_from_generic_recording_profiles(self):
        root = WORKFLOW.parents[2]
        generic = (root / "apps/datatug-app/playwright.config.ts").read_text()
        ignores = re.findall(r"testIgnore:\s*\[([^]]*)\]", generic)
        self.assertGreaterEqual(len(ignores), 2)
        # Chromium overrides the top-level ignore list; both need the entry.
        for ignored in ignores[:2]:
            self.assertIn("'access-connection-journey.spec.ts'", ignored)
        dedicated = (root / "apps/datatug-app/playwright.access.config.ts").read_text()
        self.assertIn("testMatch: 'access-connection-journey.spec.ts'", dedicated)
        self.assertNotIn("from './playwright.config'", dedicated)
        for setting in ("trace: 'off'", "screenshot: 'off'", "video: 'off'", "retries: 0", "workers: 1"):
            self.assertIn(setting, dedicated)

    def test_access_journey_keeps_its_required_owned_job_and_exact_target(self):
        root = WORKFLOW.parents[2]
        workflow = WORKFLOW.read_text()
        access = job_block(workflow, "e2e-access")
        self.assertNotIn("continue-on-error", access)
        self.assertIn("dbus-run-session -- python3 -B tools/access-ci.py run", access)
        gate = job_block(workflow, "deploy-gate")
        self.assertRegex(gate, r"(?m)^      - e2e-access$")
        lanes = re.search(r"for lane in (.+?); do", gate)
        self.assertIsNotNone(lanes)
        self.assertIn("e2e-access", lanes.group(1).split())
        owner = (root / "tools/access-ci.py").read_text()
        self.assertIn("'datatug-app:e2e-access'", owner)
        target = json.loads((root / "apps/datatug-app/project.json").read_text())["targets"]["e2e-access"]
        self.assertFalse(target["cache"])
        self.assertIn("playwright test -c apps/datatug-app/playwright.access.config.ts --forbid-only", target["options"]["command"])
        spec = (root / "apps/datatug-app/e2e/access-connection-journey.spec.ts").read_text()
        self.assertNotRegex(spec, r"\btest\.skip\s*\(")


class QueryDockOfflineLaneContractTest(unittest.TestCase):
    def test_owning_deploy_lane_checks_offline_before_sharing_the_candidate(self) -> None:
        job = job_block(WORKFLOW.read_text(encoding="utf-8"), "e2e-querydock")
        step = "Verify real packaged QueryDock offline SQLite through its owning front door"
        self.assertIn(step, job)
        offline = job[job.index(step):job.index("Share the tested QueryDock production candidate")]
        self.assertIn("matrix.contract == 'deploy'", offline)
        self.assertIn("timeout-minutes: 10", offline)
        self.assertIn("run: node apps/querydock-app/deploy/pwa-browser.mjs", offline)
        self.assertNotIn("nx run", offline)
        self.assertIn("coverage/apps/querydock-app-pwa/results", job)


if __name__ == "__main__":
    unittest.main()
