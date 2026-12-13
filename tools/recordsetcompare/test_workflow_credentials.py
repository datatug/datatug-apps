"""Keep private release authentication on every real application build path."""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
TOKEN_ENV = "GH_TOKEN: ${{ steps.core-artifact-token.outputs.token }}"


def builds_or_serves_app(step):
    if re.search(r"(?:--target=(?:build|e2e)|datatug-app:(?:build|e2e(?:-[\w-]+)?)|tools/recordsetcompare/build_app\.py)", step):
        return True
    # Direct Playwright runs also spawn the configured Nx dev server. A prior
    # production build does not remove that online verification dependency.
    for config in re.findall(r"playwright test -c ([\w/.-]+)", step):
        if "pnpm nx run datatug-app:serve:" in (ROOT / config).read_text():
            return True
    return False


class PrivateCoreWorkflowTests(unittest.TestCase):
    def test_every_app_build_or_server_command_receives_core_read_token(self):
        count = 0
        for filename in ("ci.yml", "checkout-provider-test.yml"):
            workflow = (ROOT / ".github/workflows" / filename).read_text()
            for job in re.split(r"(?m)(?=^  [\w-]+:\n)", workflow):
                consumer_steps = []
                for step in re.split(r"(?m)(?=^      - )", job):
                    if builds_or_serves_app(step):
                        consumer_steps.append(step)
                if not consumer_steps:
                    continue
                count += 1
                self.assertEqual(job.count("uses: ./.github/actions/private-core-artifact"), 1)
                self.assertLess(job.index("uses: ./.github/actions/private-core-artifact"), job.index("uses: ./.github/actions/pnpm"))
                for step in consumer_steps:
                    self.assertIn(TOKEN_ENV, step)
                # Normal job token remains available for public CLI release reads.
                for step in re.split(r"(?m)(?=^      - )", job):
                    if "gh release download" in step:
                        self.assertNotIn(TOKEN_ENV, step)
        # One per job that builds or serves the app; bundle consumers still serve it through a Playwright config.
        self.assertEqual(count, 20)

    def test_artifact_action_requests_only_core_read_permissions(self):
        action = (ROOT / ".github/actions/private-core-artifact/action.yml").read_text()
        for required in ("uses: actions/create-github-app-token@f418cff399f7aef4c2f0ad47e25ca7a6abbdd6fc", "client-id: Iv23li26w131Kv6u3IdM", "owner: datatug", "repositories: datatug-core", "permission-contents: read", "permission-attestations: read"):
            self.assertIn(required, action)
        self.assertNotIn("GITHUB_ENV", action)
        self.assertNotIn(": write", action)
        deploy = (ROOT / ".github/workflows/deploy.yml").read_text()
        self.assertIn("build-github-app-repositories: datatug-core", deploy)
        self.assertIn("BUILD_GITHUB_APP_PRIVATE_KEY: ${{ secrets.SNEAT_RELEASER_PRIVATE_KEY }}", deploy)
        self.assertNotIn("build-github-auth: true", deploy)


class NativeMutationWorkflowTests(unittest.TestCase):
    def test_every_real_agent_pin_supports_the_released_mutation_contracts(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text()
        for name in ("DATATUG_CLI_REF", "DATATUG_SESSION_CLI_REF"):
            pins = re.findall(r"(?m)^ +" + name + r": v(\d+)\.(\d+)\.(\d+)$", workflow)
            self.assertEqual(len(pins), 1, name)
            self.assertGreaterEqual(tuple(map(int, pins[0])), (0, 128, 0), name)

    def test_native_mutations_and_meanings_are_gated_by_the_required_journey_job(self):
        workflow = (ROOT / ".github/workflows/ci.yml").read_text()
        jobs = dict(re.findall(r"(?ms)^  ([\w-]+):\n(.*?)(?=^  [\w-]+:|\Z)", workflow))
        journey = jobs["journey"]
        steps = re.split(r"(?m)(?=^      - )", journey)
        general = next(step for step in steps if "name: Run journey e2e" in step)
        meanings = next(step for step in steps if "run: pnpm nx run datatug-app:e2e-meanings" in step)
        for step in (general, meanings):
            self.assertIn("needs.preflight.outputs.mode == 'full'", step)
            self.assertNotIn("continue-on-error", step)
            self.assertNotIn("--grep", step)
            self.assertIn(TOKEN_ENV, step)
        self.assertIn("--project=journey --workers=1", general)
        self.assertIn("coverage/apps/datatug-app-meanings-e2e", journey)
        self.assertIn("- journey", jobs["deploy-gate"])
        self.assertRegex(jobs["deploy-gate"], r"for lane in [^\n]+ journey ")
        config = (ROOT / "apps/datatug-app/playwright.config.ts").read_text()
        project = config[config.index("name: 'journey'"):]
        self.assertIn("testDir: './e2e/journey'", project)
        ignored = re.search(r"testIgnore: \[(.*?)\]", project, re.S).group(1)
        for filename in ("query-folders.spec.ts", "public-ovdb-connection.spec.ts", "incident-management.spec.ts"):
            self.assertTrue((ROOT / "apps/datatug-app/e2e/journey" / filename).is_file())
            self.assertNotIn(filename, ignored)


if __name__ == "__main__":
    unittest.main()
