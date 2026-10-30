#!/usr/bin/env python3
"""Print the CI run of the pull request a push to main already verified, or nothing.

A merge whose tree is byte-identical to a pull request head that went fully green has nothing left to test. Only that
exact case qualifies; anything else, including any API failure, prints nothing and the push takes the full path.
"""

import importlib.util
import json
import os
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location("workflow_baseline", Path(__file__).with_name("workflow-baseline.py"))
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)

# deploy-gate proves every lane passed; a bundle job proves the run took the full path, not the status-only one.
REQUIRED_JOBS = {"build", "test", "deploy-gate", "app-bundle-production"}


def tree(sha):
    return json.loads(baseline.api(f"/git/commits/{sha}"))["tree"]["sha"]


def verified_run(sha):
    repository = os.environ["GITHUB_REPOSITORY"]
    pulls = [
        pull
        for pull in json.loads(baseline.api(f"/commits/{sha}/pulls"))
        if pull.get("merge_commit_sha") == sha
        and pull.get("merged_at")
        and pull["base"]["ref"] == "main"
        and (pull["head"].get("repo") or {}).get("full_name") == repository
    ]
    if len(pulls) != 1:
        return None
    head = pulls[0]["head"]["sha"]
    if tree(head) != tree(sha):
        return None
    runs = json.loads(
        baseline.api(f"/actions/workflows/ci.yml/runs?head_sha={head}&event=pull_request&status=success&per_page=20")
    ).get("workflow_runs", [])
    for run in runs:
        if run.get("head_sha") != head or (run.get("head_repository") or {}).get("full_name") != repository:
            continue
        jobs = baseline.pages(f"/actions/runs/{run['id']}/jobs?filter=latest", "jobs")
        if REQUIRED_JOBS.issubset({job["name"] for job in jobs if job.get("conclusion") == "success"}):
            return run["id"]
    return None


if __name__ == "__main__":
    result = None
    try:
        if len(sys.argv) == 2:
            result = verified_run(sys.argv[1])
    except (OSError, KeyError, ValueError, TypeError, AttributeError):
        pass
    print(result or "")
