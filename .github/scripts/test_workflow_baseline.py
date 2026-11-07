"""Exact successful CI and actual deployment baseline fixtures."""

import importlib.util
import io
import json
import os
import re
from pathlib import Path
import unittest
from unittest.mock import patch
import urllib.request
import zipfile


SCRIPT = Path(__file__).with_name("workflow-baseline.py")
SPEC = importlib.util.spec_from_file_location("workflow_baseline", SCRIPT)
baseline = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(baseline)


class BaselineTest(unittest.TestCase):
    def test_artifact_redirect_scopes_authorization_to_github_origin(self):
        source = urllib.request.Request(
            "https://api.github.com/repos/datatug/datatug-apps/actions/artifacts/3/zip",
            headers={"Authorization": "Bearer fixture-token", "Accept": "application/zip"},
        )
        handler = baseline.ScopedAuthorizationRedirectHandler()
        same = handler.redirect_request(source, None, 302, "Found", {}, "https://api.github.com/next")
        self.assertEqual(same.get_header("Authorization"), "Bearer fixture-token")
        cross = handler.redirect_request(source, None, 302, "Found", {}, "https://blob.example.com/signed-archive")
        self.assertIsNone(cross.get_header("Authorization"))
        self.assertEqual(cross.get_header("Accept"), "application/zip")
        self.assertEqual(source.get_header("Authorization"), "Bearer fixture-token")
        with self.assertRaises(ValueError):
            handler.redirect_request(source, None, 302, "Found", {}, "http://blob.example.com/archive")

    def test_api_installs_scoped_redirect_handler(self):
        with patch.dict(os.environ, {"GITHUB_REPOSITORY": "datatug/datatug-apps", "GH_TOKEN": "fixture-token"}), \
             patch.object(baseline.urllib.request, "build_opener") as build_opener:
            build_opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"receipt"
            self.assertEqual(baseline.api("/actions/artifacts/3/zip"), b"receipt")
            self.assertIsInstance(build_opener.call_args.args[0], baseline.ScopedAuthorizationRedirectHandler)
            request = build_opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_header("Authorization"), "Bearer fixture-token")

    def test_ci_uses_previous_verified_success_not_failed_code_commit(self):
        sha = "a" * 40

        def api(path, accept=None):
            if "/runs?" in path:
                return json.dumps({"workflow_runs": [
                    {"id": 90, "event": "push", "conclusion": "success", "head_sha": sha, "updated_at": "2026-10-16T12:00:00Z"},
                ]}).encode()
            if "/runs/90/jobs" in path:
                return json.dumps({"jobs": [{"name": name, "conclusion": "success"} for name in
                    ("build", "test", "deploy-gate")]}).encode()
            raise AssertionError(path)

        with patch.dict(os.environ, {"GITHUB_RUN_ID": "100", "GITHUB_REPOSITORY": "datatug/datatug-apps"}), patch.object(baseline, "api", api):
            self.assertEqual(baseline.latest("ci"), sha)

    def test_scheduled_success_cannot_replace_verified_push_baseline(self):
        push_sha = "a" * 40

        def api(path, accept=None):
            if "/runs?" in path:
                return json.dumps({"workflow_runs": [
                    {"id": 91, "event": "schedule", "conclusion": "success", "head_sha": "b" * 40,
                     "updated_at": "2026-10-16T13:00:00Z"},
                    {"id": 90, "event": "push", "conclusion": "success", "head_sha": push_sha,
                     "updated_at": "2026-10-16T12:00:00Z"},
                ]}).encode()
            if "/runs/90/jobs" in path:
                return json.dumps({"jobs": [{"name": name, "conclusion": "success"} for name in
                    ("build", "test", "deploy-gate")]}).encode()
            raise AssertionError(path)

        with patch.dict(os.environ, {"GITHUB_RUN_ID": "100", "GITHUB_REPOSITORY": "datatug/datatug-apps"}), patch.object(baseline, "api", api):
            self.assertEqual(baseline.latest("ci"), push_sha)

    def test_missing_required_ci_job_has_no_shortcut_baseline(self):
        def api(path, accept=None):
            if "/runs?" in path:
                return json.dumps({"workflow_runs": [{"id": 90, "event": "push", "conclusion": "success", "head_sha": "a" * 40, "updated_at": "2026-10-16T12:00:00Z"}]}).encode()
            return json.dumps({"jobs": [{"name": "build", "conclusion": "success"}]}).encode()

        with patch.dict(os.environ, {"GITHUB_RUN_ID": "100", "GITHUB_REPOSITORY": "datatug/datatug-apps"}), patch.object(baseline, "api", api):
            self.assertIsNone(baseline.latest("ci"))

    def deploy_api(self, *, later=None, artifacts=None, run=None, jobs=None, archive=None):
        sha = "b" * 40
        marker = {"name": "deployed-sha", "id": 3, "expired": False,
                  "created_at": "2026-10-16T12:00:00Z",
                  "workflow_run": {"id": 90, "head_branch": "main", "head_sha": sha}}
        deployed_run = {"id": 90, "run_attempt": 2, "workflow_id": 358505433, "path": ".github/workflows/deploy.yml@main",
                        "event": "workflow_run", "head_branch": "main",
                        "head_repository": {"full_name": "datatug/datatug-apps"},
                        "head_sha": sha, "conclusion": "success"}
        deployed_jobs = [
            {"name": "deploy / build · deploy", "conclusion": "success", "completed_at": "2026-10-16T11:59:50Z"},
            {"name": "deploy-receipt", "conclusion": "success", "completed_at": "2026-10-16T12:00:05Z"},
        ]
        zipped_bytes = io.BytesIO()
        with zipfile.ZipFile(zipped_bytes, "w") as zipped:
            zipped.writestr("deployed-sha.json", json.dumps({"schema_version": 1, "head_sha": sha,
                                                              "run_id": 90, "run_attempt": 2}))
        def api(path, accept=None):
            if path.startswith("/actions/artifacts?name=deployed-sha"):
                return json.dumps({"artifacts": artifacts if artifacts is not None else [marker]}).encode()
            if path == "/actions/workflows/deploy.yml":
                return json.dumps({"id": 358505433, "path": ".github/workflows/deploy.yml"}).encode()
            if path == "/actions/workflows/ci.yml":
                return json.dumps({"id": 358505432, "path": ".github/workflows/ci.yml"}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?"):
                return json.dumps({"workflow_runs": []}).encode()
            if path == "/actions/runs/90":
                return json.dumps(run if run is not None else deployed_run).encode()
            if "/actions/runs/90/jobs?" in path:
                return json.dumps({"jobs": jobs if jobs is not None else deployed_jobs}).encode()
            if path == "/actions/artifacts/3/zip":
                return archive if archive is not None else zipped_bytes.getvalue()
            if path.startswith("/actions/workflows/deploy.yml/runs?"):
                return json.dumps({"workflow_runs": later if later is not None else [
                    {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]}).encode()
            if "/actions/runs/95/jobs?" in path:
                return json.dumps({"jobs": [{"name": "deploy / build · deploy", "conclusion": "skipped"}]}).encode()
            raise AssertionError(path)
        return api

    def deploy_baseline(self, api):
        with patch.dict(os.environ, {"GITHUB_RUN_ID": "100", "GITHUB_REPOSITORY": "datatug/datatug-apps"}), patch.object(baseline, "api", api):
            return baseline.latest("deploy")

    def test_actual_deploy_receipt_is_required(self):
        self.assertEqual(self.deploy_baseline(self.deploy_api()), "b" * 40)
        self.assertIsNone(self.deploy_baseline(self.deploy_api(artifacts=[])))

    def test_later_skipped_metadata_deploy_keeps_verified_receipt(self):
        later = [{"id": 95, "updated_at": "2026-10-16T13:00:00Z"},
                 {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]
        self.assertEqual(self.deploy_baseline(self.deploy_api(later=later)), "b" * 40)

    def test_later_unreceipted_or_unknown_deploy_forces_normal_deployment(self):
        later = [{"id": 95, "updated_at": "2026-10-16T13:00:00Z"},
                 {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]
        api = self.deploy_api(later=later)
        def unreceipted(path, accept=None):
            if "/actions/runs/95/jobs?" in path:
                return json.dumps({"jobs": [{"name": "deploy / build · deploy", "conclusion": "success"}]}).encode()
            return api(path, accept)
        self.assertIsNone(self.deploy_baseline(unreceipted))
        def failed_after_publish(path, accept=None):
            if "/actions/runs/95/jobs?" in path:
                return json.dumps({"jobs": [{"name": "deploy / build · deploy", "conclusion": "failure"}]}).encode()
            return api(path, accept)
        self.assertIsNone(self.deploy_baseline(failed_after_publish))
        def unknown(path, accept=None):
            if "/actions/runs/95/jobs?" in path:
                return json.dumps({"jobs": []}).encode()
            return api(path, accept)
        self.assertIsNone(self.deploy_baseline(unknown))

    def test_later_rerun_with_skipped_latest_attempt_cannot_hide_prior_publication(self):
        later = [{"id": 95, "run_attempt": 2, "updated_at": "2026-10-16T13:00:00Z"},
                 {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]
        api = self.deploy_api(later=later)
        def published_before_skip(path, accept=None):
            if "/actions/runs/95/jobs?" in path:
                self.assertIn("filter=all", path)
                return json.dumps({"jobs": [
                    {"name": "deploy / build · deploy", "conclusion": "success", "run_attempt": 1},
                    {"name": "deploy / build · deploy", "conclusion": "skipped", "run_attempt": 2},
                ]}).encode()
            return api(path, accept)
        self.assertIsNone(self.deploy_baseline(published_before_skip))

    def test_newer_attempt_without_receipt_forces_normal_deployment(self):
        later = [{"id": 90, "run_attempt": 3, "updated_at": "2026-10-16T13:00:00Z"}]
        self.assertIsNone(self.deploy_baseline(self.deploy_api(later=later)))

    def test_receipt_run_attempt_and_head_must_match_provider(self):
        run = {"id": 90, "run_attempt": 3, "workflow_id": 358505433, "path": ".github/workflows/deploy.yml@main",
               "event": "workflow_run", "head_branch": "main",
               "head_repository": {"full_name": "datatug/datatug-apps"},
               "head_sha": "b" * 40, "conclusion": "success"}
        self.assertIsNone(self.deploy_baseline(self.deploy_api(run=run)))
        run["run_attempt"] = 2
        run["head_sha"] = "c" * 40
        self.assertIsNone(self.deploy_baseline(self.deploy_api(run=run)))

    def test_marker_from_other_workflow_or_branch_cannot_authorize_skip(self):
        run = {"id": 90, "run_attempt": 2, "workflow_id": 999, "path": ".github/workflows/other.yml@feature",
               "event": "pull_request", "head_branch": "feature",
               "head_repository": {"full_name": "other/repo"},
               "head_sha": "b" * 40, "conclusion": "success"}
        self.assertIsNone(self.deploy_baseline(self.deploy_api(run=run)))

    def test_receipt_archive_must_be_small_and_single_file(self):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as zipped:
            zipped.writestr("deployed-sha.json", "x" * 4097)
        self.assertIsNone(self.deploy_baseline(self.deploy_api(archive=archive.getvalue())))
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as zipped:
            zipped.writestr("deployed-sha.json", json.dumps({"schema_version": 1, "head_sha": "b" * 40,
                                                              "run_id": 90, "run_attempt": 2}))
            zipped.writestr("extra.txt", "unexpected")
        self.assertIsNone(self.deploy_baseline(self.deploy_api(archive=archive.getvalue())))

    def test_local_sort_checks_newest_marker_regardless_of_api_order(self):
        old = {"name": "deployed-sha", "id": 4, "expired": False,
               "created_at": "2026-10-16T11:00:00Z",
               "workflow_run": {"id": 80, "head_branch": "main", "head_sha": "a" * 40}}
        new = {"name": "deployed-sha", "id": 3, "expired": False,
               "created_at": "2026-10-16T12:00:00Z",
               "workflow_run": {"id": 90, "head_branch": "main", "head_sha": "b" * 40}}
        self.assertEqual(self.deploy_baseline(self.deploy_api(artifacts=[old, new])), "b" * 40)
        new["expired"] = True
        self.assertIsNone(self.deploy_baseline(self.deploy_api(artifacts=[old, new])))

    def test_current_run_and_old_runs_do_not_replace_actual_receipt(self):
        later = [{"id": 100, "updated_at": "2026-10-16T13:00:00Z"},
                 {"id": 80, "updated_at": "2026-10-16T11:00:00Z"},
                 {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]
        self.assertEqual(self.deploy_baseline(self.deploy_api(later=later)), "b" * 40)

    def test_filtered_artifacts_and_later_runs_are_paginated_and_sorted_locally(self):
        marker = {"name": "deployed-sha", "id": 3, "expired": False,
                  "created_at": "2026-10-16T12:00:00Z",
                  "workflow_run": {"id": 90, "head_branch": "main", "head_sha": "b" * 40}}
        old_artifacts = [{"name": "deployed-sha", "id": n + 1000, "expired": False,
                          "created_at": "2026-10-15T11:00:00Z",
                          "workflow_run": {"id": n + 1000, "head_branch": "main", "head_sha": "a" * 40}}
                         for n in range(100)]
        old_runs = [{"id": n + 1000, "updated_at": "2026-10-15T11:00:00Z"} for n in range(100)]
        api = self.deploy_api()
        def paged(path, accept=None):
            if path.startswith("/actions/artifacts?name=deployed-sha"):
                return json.dumps({"artifacts": old_artifacts if path.endswith("page=1") else [marker]}).encode()
            if path.startswith("/actions/workflows/deploy.yml/runs?"):
                return json.dumps({"workflow_runs": old_runs if path.endswith("page=1") else [
                    {"id": 90, "run_attempt": 2, "updated_at": "2026-10-16T12:00:06Z"}]}).encode()
            return api(path, accept)
        self.assertEqual(self.deploy_baseline(paged), "b" * 40)

    def test_many_later_runs_or_malformed_time_take_full_path(self):
        later = [{"id": n + 1000, "updated_at": "2026-10-16T13:00:00Z"} for n in range(11)]
        api = self.deploy_api(later=later)
        def skipped(path, accept=None):
            if path.startswith("/actions/runs/1") and "/jobs?" in path:
                return json.dumps({"jobs": [{"name": "deploy / build · deploy", "conclusion": "skipped"}]}).encode()
            return api(path, accept)
        self.assertIsNone(self.deploy_baseline(skipped))
        later[0]["updated_at"] = "unexpected"
        with self.assertRaises(ValueError):
            self.deploy_baseline(skipped)


class WorkflowCancellationTest(unittest.TestCase):
    def jobs(self):
        source = (Path(__file__).parents[1] / "workflows" / "ci.yml").read_text()
        jobs = {}
        current = None
        for line in source.splitlines():
            match = re.fullmatch(r"  ([a-z0-9-]+):", line)
            if match:
                current = match.group(1)
                jobs[current] = []
            elif current:
                jobs[current].append(line)
        return {name: "\n".join(lines) for name, lines in jobs.items()}, source

    def test_required_jobs_admit_failure_but_honor_workflow_cancellation(self):
        jobs, source = self.jobs()
        ordinary = " && github.event_name != 'workflow_dispatch' && needs.preflight.outputs.e2e != 'false'"
        expected = {name: ordinary for name in (
            "e2e-checkout", "e2e-app", "e2e-app-gates", "e2e-querydock", "e2e-fiddle-feedback", "e2e-query-mobile",
            "e2e-demo-sqlite", "e2e-challenges", "e2e-demo-handoff", "deploy-gate", "journey", "e2e-browser-providers",
        )}
        expected.update({"build": "", "test": "", "test-main": "", "test-main-isolated": "",
            "e2e-cloud-logs": " && needs.preflight.outputs.e2e != 'false'",
            "e2e-first-cloud-project": " && needs.preflight.outputs.e2e != 'false'",
            "agent-links": " && vars.DATATUG_LINKS_CLI_REF != '' && needs.preflight.outputs.e2e != 'false'"})
        self.assertEqual(len(expected), 19)
        for name, suffix in expected.items():
            with self.subTest(job=name):
                self.assertEqual(re.findall(r"^    if: (.+)$", jobs[name], re.MULTILINE),
                                 ["${{ !cancelled()" + suffix + " }}"])
        # Cancelling jobs must not erase the separate failure cleanup policies.
        self.assertTrue(any(line.startswith("        if:") and "always()" in line
                            for line in source.splitlines()))

    def test_lane_outside_the_gate_stops_no_deploy_and_moves_no_baseline(self):
        # Deploy jobs need only deploy-gate, so staying out of it is what keeps a failure from stopping a deploy.
        # continue-on-error keeps a failure from reddening the run: workflow-baseline.py and nx-set-shas take the last
        # successful run on main as their base, and pr-verdict.py needs a verified parent. Verdict reuse must not
        # require the lane either. Move the lane into the gate and drop this together.
        jobs, _ = self.jobs()
        for deploy in ("deploy-app", "deploy-querydock"):
            self.assertRegex(jobs[deploy], r"(?m)^    needs: deploy-gate$")
        self.assertRegex(jobs["e2e-first-cloud-project"], r"(?m)^    continue-on-error: true$")
        self.assertNotIn("e2e-first-cloud-project", jobs["deploy-gate"])
        verdict = (Path(__file__).resolve().parent / "pr-verdict.py").read_text()
        self.assertNotIn("e2e-first-cloud-project", verdict)

    def test_cancellable_deploy_gate_still_requires_every_original_lane(self):
        jobs, _ = self.jobs()
        gate = jobs["deploy-gate"]
        needs = gate.split("    needs:\n", 1)[1].split("    steps:\n", 1)[0]
        self.assertEqual(set(re.findall(r"^      - ([a-z0-9-]+)$", needs, re.MULTILINE)), {
            "preflight", "build", "test", "test-main", "test-main-isolated", "e2e-checkout", "e2e-app", "e2e-app-gates", "e2e-querydock", "e2e-fiddle-feedback",
            "e2e-query-mobile", "e2e-demo-sqlite", "e2e-challenges", "e2e-demo-handoff", "journey",
            "agent-links", "e2e-cloud-logs", "e2e-browser-providers", "e2e-access",
        })
        self.assertIn('if [[ "$result" == success || ( "$lane" == agent-links && "$result" == skipped ) ]]; then', gate)
        self.assertIn('bad=1', gate)
        self.assertIn('exit "$bad"', gate)


class QueryDockBaselineTest(unittest.TestCase):
    """The QueryDock receipt: its own artifact, workflows and job names, the same rules as the datatug.app receipt."""

    SHA = "c" * 40

    def api(self, *, artifact_file="querydock-deployed-sha.json", jobs=None, later_jobs=None, artifacts=None):
        marker = {"name": "querydock-deployed-sha", "id": 7, "expired": False, "created_at": "2026-11-05T12:00:00Z",
                  "workflow_run": {"id": 91, "head_branch": "main", "head_sha": self.SHA}}
        run = {"id": 91, "run_attempt": 1, "workflow_id": 358505432, "event": "push", "head_branch": "main",
               "head_repository": {"full_name": "datatug/datatug-apps"}, "head_sha": self.SHA, "conclusion": "success"}
        # A merge-time CI run: the app's jobs are there too and must not count as QueryDock's.
        run_jobs = jobs if jobs is not None else [
            {"name": "deploy-querydock / gate", "conclusion": "success", "completed_at": "2026-11-05T11:58:00Z"},
            {"name": "deploy-querydock / deploy", "conclusion": "success", "completed_at": "2026-11-05T11:59:50Z"},
            {"name": "deploy-querydock / deploy-receipt", "conclusion": "success", "completed_at": "2026-11-05T12:00:05Z"},
            {"name": "deploy-app / deploy / build · deploy", "conclusion": "success", "completed_at": "2026-11-05T11:59:00Z"},
            {"name": "deploy-app / deploy-receipt", "conclusion": "success", "completed_at": "2026-11-05T11:59:30Z"},
        ]
        zipped_bytes = io.BytesIO()
        with zipfile.ZipFile(zipped_bytes, "w") as zipped:
            zipped.writestr(artifact_file, json.dumps({"schema_version": 1, "head_sha": self.SHA, "run_id": 91, "run_attempt": 1}))

        def api(path, accept=None):
            if path.startswith("/actions/artifacts?name=querydock-deployed-sha"):
                return json.dumps({"artifacts": artifacts if artifacts is not None else [marker]}).encode()
            if path == "/actions/workflows/deploy-querydock.yml":
                return json.dumps({"id": 358505434, "path": ".github/workflows/deploy-querydock.yml"}).encode()
            if path == "/actions/workflows/ci.yml":
                return json.dumps({"id": 358505432, "path": ".github/workflows/ci.yml"}).encode()
            if path == "/actions/runs/91":
                return json.dumps(run).encode()
            if "/actions/runs/91/jobs?" in path:
                return json.dumps({"jobs": run_jobs}).encode()
            if path == "/actions/artifacts/7/zip":
                return zipped_bytes.getvalue()
            if path.startswith("/actions/workflows/deploy-querydock.yml/runs?"):
                return json.dumps({"workflow_runs": []}).encode()
            if path.startswith("/actions/workflows/ci.yml/runs?"):
                runs = [{"id": 91, "run_attempt": 1, "updated_at": "2026-11-05T12:00:06Z"}]
                if later_jobs is not None:
                    runs.append({"id": 96, "run_attempt": 1, "updated_at": "2026-11-05T13:00:00Z"})
                return json.dumps({"workflow_runs": runs}).encode()
            if "/actions/runs/96/jobs?" in path:
                return json.dumps({"jobs": later_jobs}).encode()
            raise AssertionError(path)
        return api

    def baseline(self, api):
        with patch.dict(os.environ, {"GITHUB_RUN_ID": "100", "GITHUB_REPOSITORY": "datatug/datatug-apps"}), patch.object(baseline, "api", api):
            return baseline.latest("deploy-querydock")

    def test_ci_receipt_is_found(self):
        self.assertEqual(self.baseline(self.api()), self.SHA)

    def test_no_receipt_means_no_baseline(self):
        self.assertIsNone(self.baseline(self.api(artifacts=[])))

    def test_old_text_receipt_is_not_accepted(self):
        # Before this change the deploy job uploaded querydock-deployed-sha.txt holding only the SHA.
        self.assertIsNone(self.baseline(self.api(artifact_file="querydock-deployed-sha.txt")))

    def test_receipt_without_its_receipt_job_is_not_accepted(self):
        jobs = [{"name": "deploy-querydock / deploy", "conclusion": "success", "completed_at": "2026-11-05T11:59:50Z"},
                {"name": "deploy-app / deploy-receipt", "conclusion": "success", "completed_at": "2026-11-05T12:00:05Z"}]
        self.assertIsNone(self.baseline(self.api(jobs=jobs)))

    def test_later_skipped_querydock_deploy_keeps_the_receipt(self):
        later = [{"name": "deploy-querydock / gate", "conclusion": "success"},
                 {"name": "deploy-querydock / deploy", "conclusion": "skipped"},
                 {"name": "deploy-app / deploy / build · deploy", "conclusion": "success"}]
        self.assertEqual(self.baseline(self.api(later_jobs=later)), self.SHA)

    def test_later_published_querydock_deploy_without_receipt_forces_a_deploy(self):
        later = [{"name": "deploy-querydock / deploy", "conclusion": "success"}]
        self.assertIsNone(self.baseline(self.api(later_jobs=later)))

    def test_later_run_without_a_querydock_deploy_job_forces_a_deploy(self):
        self.assertIsNone(self.baseline(self.api(later_jobs=[{"name": "deploy-querydock / gate", "conclusion": "success"}])))

    def test_app_publish_pattern_does_not_match_querydock_jobs(self):
        app = baseline.DEPLOY_TARGETS["deploy"]["publish"]
        querydock = baseline.DEPLOY_TARGETS["deploy-querydock"]["publish"]
        for name in ("deploy-querydock", "deploy-querydock / deploy", "deploy-querydock / gate", "deploy-querydock / deploy-receipt"):
            self.assertIsNone(app.fullmatch(name), name)
        for name in ("deploy-app / deploy / build · deploy", "deploy-app", "deploy-gate", "deploy-incidentius", "deploy-querydock / gate", "deploy-receipt"):
            self.assertIsNone(querydock.fullmatch(name), name)


if __name__ == "__main__":
    unittest.main()
