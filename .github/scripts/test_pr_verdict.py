"""Fake-API tests for reusing a pull request's CI verdict on the merge push."""

import importlib.util
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("pr_verdict", Path(__file__).with_name("pr-verdict.py"))
verdict = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verdict)

REPO = "datatug/datatug-apps"
GREEN = ["build", "test", "deploy-gate", "app-bundle-production"]


class VerdictTest(unittest.TestCase):
    def fake(self, pulls=None, head_tree="T", runs=None, jobs=None):
        pull = {"merge_commit_sha": "M", "merged_at": "2026-10-30T00:00:00Z", "base": {"ref": "main"},
                "head": {"sha": "H", "repo": {"full_name": REPO}}}
        run = {"id": 7, "head_sha": "H", "head_repository": {"full_name": REPO}}
        def api(path, accept=None):
            if path == "/commits/M/pulls":
                return json.dumps([pull] if pulls is None else pulls).encode()
            if path == "/git/commits/M":
                return json.dumps({"tree": {"sha": "T"}}).encode()
            if path == "/git/commits/H":
                return json.dumps({"tree": {"sha": head_tree}}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?head_sha=H&event=pull_request&status=success"):
                return json.dumps({"workflow_runs": [run] if runs is None else runs}).encode()
            if path.startswith("/actions/runs/7/jobs"):
                names = GREEN if jobs is None else jobs
                return json.dumps({"total_count": len(names), "jobs": [{"name": n, "conclusion": "success"} for n in names]}).encode()
            raise AssertionError(path)
        return api

    def run_with(self, **kwargs):
        with patch.dict(os.environ, {"GITHUB_REPOSITORY": REPO}), patch.object(verdict.baseline, "api", self.fake(**kwargs)):
            return verdict.verified_run("M")

    def test_identical_tree_with_a_full_green_run_is_reused(self):
        self.assertEqual(self.run_with(), 7)

    def test_a_tree_that_moved_is_not_reused(self):
        self.assertIsNone(self.run_with(head_tree="other"))

    def test_a_status_only_run_without_a_bundle_build_is_not_reused(self):
        self.assertIsNone(self.run_with(jobs=["build", "test", "deploy-gate"]))

    def test_a_run_without_deploy_gate_is_not_reused(self):
        self.assertIsNone(self.run_with(jobs=["build", "test", "app-bundle-production"]))

    def test_no_green_run_is_not_reused(self):
        self.assertIsNone(self.run_with(runs=[]))

    def test_a_run_of_another_head_or_repository_is_not_reused(self):
        self.assertIsNone(self.run_with(runs=[{"id": 7, "head_sha": "X", "head_repository": {"full_name": REPO}}]))
        self.assertIsNone(self.run_with(runs=[{"id": 7, "head_sha": "H", "head_repository": {"full_name": "evil/r"}}]))

    def test_a_push_without_exactly_one_merged_pull_request_is_not_reused(self):
        self.assertIsNone(self.run_with(pulls=[]))
        fork = {"merge_commit_sha": "M", "merged_at": "x", "base": {"ref": "main"}, "head": {"sha": "H", "repo": {"full_name": "evil/r"}}}
        self.assertIsNone(self.run_with(pulls=[fork]))
        other_base = {"merge_commit_sha": "M", "merged_at": "x", "base": {"ref": "dev"}, "head": {"sha": "H", "repo": {"full_name": REPO}}}
        self.assertIsNone(self.run_with(pulls=[other_base]))
        unrelated = {"merge_commit_sha": "Z", "merged_at": "x", "base": {"ref": "main"}, "head": {"sha": "H", "repo": {"full_name": REPO}}}
        self.assertIsNone(self.run_with(pulls=[unrelated]))


if __name__ == "__main__":
    unittest.main()
