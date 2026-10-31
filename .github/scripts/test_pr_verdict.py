"""Fake-API tests for reusing a pull request's CI verdict on the merge push."""

import importlib.util
import io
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
PARENT_RUN = {"id": 5, "head_sha": "P", "head_branch": "main", "event": "push", "conclusion": "success",
              "head_repository": {"full_name": REPO}}


class VerdictTest(unittest.TestCase):
    def setUp(self):
        patcher = patch.object(verdict, "LOOKUP_DELAY_SECONDS", 0)
        patcher.start()
        self.addCleanup(patcher.stop)
        stderr = patch("sys.stderr", io.StringIO())
        self.stderr = stderr.start()
        self.addCleanup(stderr.stop)

    def fake(self, pulls=None, runs=None, jobs=None, artifacts=None, parents=None, pull_lookups=None,
             parent_runs=None, parent_jobs=None, unfinished_jobs=(), failed_jobs=None):
        pull = {"merge_commit_sha": "M", "merged_at": "2026-10-30T00:00:00Z", "base": {"ref": "main"},
                "head": {"sha": "H", "repo": {"full_name": REPO}}}
        run = {"id": 7, "head_sha": "H", "head_repository": {"full_name": REPO}}
        lookups = iter(pull_lookups or [])
        def api(path, accept=None):
            if path == "/commits/M/pulls":
                answer = next(lookups, [pull] if pulls is None else pulls)
                return json.dumps(answer).encode()
            if path == "/git/commits/M":
                return json.dumps({"tree": {"sha": "T"}, "parents": [{"sha": "P"}] if parents is None else parents}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?head_sha=H&event=pull_request&per_page"):
                return json.dumps({"workflow_runs": [run] if runs is None else runs}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?head_sha=P&event=push&status=success&branch=main"):
                return json.dumps({"workflow_runs": [PARENT_RUN] if parent_runs is None else parent_runs}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?head_sha=Z&event=push&status=success&branch=main"):
                return json.dumps({"workflow_runs": []}).encode()
            if path.startswith("/actions/runs/5/jobs?filter=latest"):
                jobs_of_parent = {"build": "success", "test": "success", "deploy-gate": "success"}
                if parent_jobs is not None:
                    jobs_of_parent = parent_jobs
                return json.dumps({"jobs": [{"name": n, "conclusion": c} for n, c in jobs_of_parent.items()]}).encode()
            if path.startswith("/actions/runs/4/jobs?filter=latest"):
                return json.dumps({"jobs": [{"name": "deploy-gate", "conclusion": "failure"}]}).encode()
            if path == "/git/commits/P":
                return json.dumps({"tree": {"sha": "B"}}).encode()
            if path == "/actions/runs/7/artifacts?name=tested-tree-T-base-B":
                names = [{"name": "tested-tree-T-base-B", "expired": False}] if artifacts is None else artifacts
                return json.dumps({"artifacts": names}).encode()
            if path.startswith("/actions/runs/8/artifacts"):
                return json.dumps({"artifacts": [{"name": "tested-tree-T-base-B", "expired": False}]}).encode()
            if path.startswith("/actions/runs/8/jobs?filter=latest"):
                return json.dumps({"jobs": [{"name": n, "conclusion": "success"} for n in GREEN]}).encode()
            if path.startswith("/actions/runs/7/jobs?filter=latest"):
                names = GREEN if jobs is None else jobs
                listed = [{"name": n, "conclusion": "success"} for n in names] + [{"name": n, "conclusion": None} for n in unfinished_jobs]
                listed += [{"name": n, "conclusion": c} for n, c in (failed_jobs or {}).items()]
                return json.dumps({"total_count": len(listed), "jobs": listed}).encode()
            raise AssertionError(path)
        return api

    def run_with(self, **kwargs):
        with patch.dict(os.environ, {"GITHUB_REPOSITORY": REPO}), \
                patch.object(verdict.baseline, "api", self.fake(**kwargs)):
            return verdict.verified_run("M")

    def test_a_verified_parent_and_a_run_of_this_tree_that_passed_the_required_jobs_is_reused(self):
        self.assertEqual(self.run_with(), 7)

    def test_a_failed_or_unfinished_parent_is_not_reused(self):
        # A pull request's run covers only its own diff: the parent must already be verified on main.
        self.assertIsNone(self.run_with(parent_runs=[]))

    def test_a_run_that_passed_deploy_gate_is_reused_while_github_still_lists_it_as_running(self):
        # The merge of #659 ran in full: its run's jobs had finished, but the run only completed 5 minutes later.
        running = {"id": 7, "head_sha": "H", "head_repository": {"full_name": REPO}, "status": "in_progress", "conclusion": None}
        self.assertEqual(self.run_with(runs=[running], unfinished_jobs=["e2e-first-cloud-project"]), 7)

    def test_a_run_whose_required_job_has_not_finished_is_not_reused(self):
        self.assertIsNone(self.run_with(jobs=["build", "test", "app-bundle-production"], unfinished_jobs=["deploy-gate"]))

    def test_a_required_job_that_did_not_succeed_is_not_reused(self):
        for conclusion in ("failure", "cancelled", "skipped"):
            for job in GREEN:
                with self.subTest(job=job, conclusion=conclusion):
                    passing = [name for name in GREEN if name != job]
                    self.assertIsNone(self.run_with(jobs=passing, failed_jobs={job: conclusion}))

    def test_a_newer_red_run_of_the_tree_overrides_an_older_green_one(self):
        run = {"head_sha": "H", "head_repository": {"full_name": REPO}}
        newest_red, older_green = {**run, "id": 7}, {**run, "id": 8}
        self.assertIsNone(self.run_with(runs=[newest_red, older_green], jobs=["build", "test"]))

    def test_a_newer_run_on_another_base_does_not_hide_the_run_of_this_base(self):
        run = {"head_sha": "H", "head_repository": {"full_name": REPO}}
        self.assertEqual(self.run_with(runs=[{**run, "id": 7}, {**run, "id": 8}], artifacts=[]), 8)

    def test_each_way_of_not_reusing_says_why(self):
        for kwargs, reason in (({"parents": []}, "no parent"), ({"parent_runs": []}, "parent P"),
                               ({"pulls": []}, "no single merged pull request"), ({"runs": []}, "no run of H tested"),
                               ({"jobs": ["build", "test", "deploy-gate"]}, "run 7 did not pass app-bundle-production")):
            with self.subTest(reason=reason):
                self.stderr.truncate(0)
                self.stderr.seek(0)
                self.assertIsNone(self.run_with(**kwargs))
                self.assertIn("::notice::No verdict reuse: ", self.stderr.getvalue())
                self.assertIn(reason, self.stderr.getvalue())

    def test_a_verified_parent_that_is_not_the_latest_verified_push_is_reused(self):
        # An older commit's run can finish after its child's, as it did for the merge of #655.
        with patch.object(verdict.baseline, "latest", lambda mode: "older"):
            self.assertEqual(self.run_with(), 7)

    def test_a_parent_run_missing_or_failing_a_required_job_is_not_reused(self):
        for job in ("build", "test", "deploy-gate"):
            with self.subTest(job=job):
                passing = {name: "success" for name in ("build", "test", "deploy-gate") if name != job}
                self.assertIsNone(self.run_with(parent_jobs=passing))
                self.assertIsNone(self.run_with(parent_jobs={**passing, job: "failure"}))

    def test_a_parent_run_of_anything_but_a_green_push_of_that_commit_to_main_is_not_reused(self):
        for field, value in (("head_sha", "X"), ("head_branch", "dev"), ("event", "workflow_dispatch"),
                             ("conclusion", "failure"), ("head_repository", {"full_name": "evil/r"})):
            with self.subTest(field=field):
                self.assertIsNone(self.run_with(parent_runs=[{**PARENT_RUN, field: value}]))

    def test_a_later_green_parent_run_counts_after_a_green_run_with_a_failed_job(self):
        self.assertEqual(self.run_with(parent_runs=[{**PARENT_RUN, "id": 4}, PARENT_RUN]), 7)

    def test_only_the_first_parent_is_the_one_on_main(self):
        self.assertEqual(self.run_with(parents=[{"sha": "P"}, {"sha": "Z"}]), 7)
        self.assertIsNone(self.run_with(parents=[{"sha": "Z"}, {"sha": "P"}]))

    def test_a_commit_without_parents_is_not_reused(self):
        self.assertIsNone(self.run_with(parents=[]))

    def test_a_run_that_tested_another_tree_is_not_reused(self):
        self.assertIsNone(self.run_with(artifacts=[]))
        self.assertIsNone(self.run_with(artifacts=[{"name": "tested-tree-other-base-B", "expired": False}]))

    def test_the_same_tree_tested_on_another_base_is_not_reused(self):
        # main moved and moved back: the run's `nx affected` diff did not cover what its base already held.
        self.assertIsNone(self.run_with(artifacts=[{"name": "tested-tree-T-base-other", "expired": False}]))

    def test_an_expired_tree_record_is_not_reused(self):
        self.assertIsNone(self.run_with(artifacts=[{"name": "tested-tree-T-base-B", "expired": True}]))

    def test_a_docs_only_run_without_a_bundle_build_is_not_reused(self):
        self.assertIsNone(self.run_with(jobs=["build", "test", "deploy-gate"]))

    def test_a_run_without_deploy_gate_is_not_reused(self):
        self.assertIsNone(self.run_with(jobs=["build", "test", "app-bundle-production"]))

    def test_no_run_of_the_head_is_not_reused(self):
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

    def test_a_pull_request_github_links_a_moment_late_is_still_found(self):
        self.assertEqual(self.run_with(pull_lookups=[[], []]), 7)


if __name__ == "__main__":
    unittest.main()
