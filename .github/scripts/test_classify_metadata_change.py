"""Git fixture tests for the metadata-only CI fast path."""

import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


spec = importlib.util.spec_from_file_location("classifier", Path(__file__).with_name("classify-metadata-change.py"))
classifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(classifier)


class ClassificationTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.previous = Path.cwd()
        os.chdir(self.root)
        self.addCleanup(os.chdir, self.previous)
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.write("spec/plans/example.md", "---\nformat: https://specscore.md/plan-specification\nstatus: Draft\n---\n# Plan: Example\n\n**Status:** Draft\n\nProse.\n")
        self.write("spec/plans/README.md", "---\nformat: https://specscore.md/plans-index-specification\n---\n\n# Plans\n\n## Contents\n\n| Plan | Status | Owner |\n| --- | --- | --- |\n| [example](example.md) | Draft | alex |\n")
        self.base = self.commit()

    def git(self, *args):
        return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL).decode().strip()

    def write(self, path, data):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(data)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def result(self):
        return classifier.classify(self.base, self.commit())

    def changed(self, *paths):
        for path in paths:
            self.write(path, "changed\n")
        return classifier.classify(self.base, self.commit())

    def test_documentation_is_eligible(self):
        self.assertIsNone(self.changed("spec/plans/example.md", "spec/features/x/README.md", "docs/a/b.md", "AGENTS.md"))

    def test_added_and_deleted_documentation_is_eligible(self):
        (self.root / "spec/plans/README.md").unlink()
        self.assertIsNone(self.changed("docs/new.md"))

    def test_source_mixed_with_documentation_is_full(self):
        self.assertEqual(self.changed("docs/a.md", "src/a.ts"), "path is outside documentation")

    def test_markdown_elsewhere_is_full(self):
        self.assertEqual(self.changed("apps/datatug-app/src/assets/help.md"), "path is outside documentation")
        self.assertEqual(self.changed("libs/x/README.md"), "path is outside documentation")

    def test_non_markdown_under_docs_is_full(self):
        self.assertEqual(self.changed("spec/plans/data.json"), "path is outside documentation")

    def test_rename_out_of_documentation_is_full(self):
        (self.root / "apps").mkdir()
        self.git("mv", "spec/plans/example.md", "apps/example.md")
        self.assertEqual(classifier.classify(self.base, self.commit()), "path is outside documentation")

    def test_mode_change_is_full(self):
        os.chmod(self.root / "spec/plans/example.md", 0o755)
        self.assertEqual(classifier.classify(self.base, self.commit()), "non-regular file or mode change")

    def test_symlink_is_full(self):
        (self.root / "spec/plans/example.md").unlink()
        (self.root / "spec/plans/example.md").symlink_to("README.md")
        self.assertEqual(classifier.classify(self.base, self.commit()), "non-regular file or mode change")

    def test_cumulative_range_detects_intervening_code_change(self):
        self.write("src/a.ts", "x")
        self.commit()
        self.assertEqual(self.changed("docs/a.md"), "path is outside documentation")

    def landing(self, *paths):
        for path in paths:
            self.write(path, "changed\n")
        return classifier.classify(self.base, self.commit(), allow_landing=True)

    def test_incidentius_landing_only_is_landing_only(self):
        self.assertEqual(self.landing("landings/incidentius/src/pages/index.astro"), classifier.LANDING_ONLY)

    def test_go_fixture_and_ci_changes_run_the_full_test_job(self):
        for path in ("apps/datatug-app/e2e/fixtures/prepare-browser-fixture.go",
                     "apps/datatug-app/e2e/fixtures/new_helper_test.go",
                     ".github/scripts/check-go-coverage.sh", ".github/workflows/ci.yml"):
            with self.subTest(path=path):
                self.assertEqual(self.landing(path), "path is outside documentation and the Incidentius landing")
                self.base = self.git("rev-parse", "HEAD")

    def test_incidentius_landing_with_documentation_is_landing_only(self):
        self.assertEqual(self.landing("landings/incidentius/src/a.ts", "docs/a.md"), classifier.LANDING_ONLY)

    def test_documentation_only_stays_documentation_with_landing_allowed(self):
        self.assertIsNone(self.landing("docs/a.md"))

    def test_incidentius_landing_with_app_source_is_full(self):
        self.assertEqual(
            self.landing("landings/incidentius/src/a.ts", "apps/datatug-app/src/main.ts"),
            "path is outside documentation and the Incidentius landing",
        )

    def test_incidentius_landing_with_shared_input_is_full(self):
        for shared in ("pnpm-lock.yaml", "package.json", "pnpm-workspace.yaml", "nx.json", "eslint.config.mjs"):
            with self.subTest(shared=shared):
                self.assertEqual(
                    self.landing("landings/incidentius/src/a.ts", shared),
                    "path is outside documentation and the Incidentius landing",
                )

    def test_lookalike_landing_directory_is_full(self):
        self.assertEqual(
            self.landing("landings/incidentius-old/a.ts"), "path is outside documentation and the Incidentius landing"
        )

    def test_landing_is_full_without_allow_landing(self):
        self.assertEqual(self.changed("landings/incidentius/src/a.ts"), "path is outside documentation")

    def test_landing_mode_change_is_full(self):
        self.write("landings/incidentius/scripts/x.sh", "x")
        self.base = self.commit()
        os.chmod(self.root / "landings/incidentius/scripts/x.sh", 0o755)
        self.assertEqual(classifier.classify(self.base, self.commit(), allow_landing=True), "non-regular file or mode change")

    def test_cli_prints_landing_only(self):
        self.write("landings/incidentius/src/a.ts", "changed\n")
        head = self.commit()
        script = Path(__file__).with_name("classify-metadata-change.py")
        out = subprocess.check_output(["python3", str(script), self.base, head]).decode().strip()
        self.assertEqual(out, "incidentius-only")

    def test_empty_and_missing_ranges_are_full(self):
        self.assertEqual(classifier.classify(self.base, self.base), "invalid or empty revision range")
        self.assertEqual(classifier.classify("0" * 40, self.base), "Git revision inspection failed")


if __name__ == "__main__":
    unittest.main()
