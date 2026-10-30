#!/usr/bin/env python3
"""Print the CI run of the pull request a push to main already verified, or nothing.

A merge has nothing left to test only when both of these hold:
  - its parent is the last verified push to main. A pull request run covers its own diff (`nx affected`), so without
    this a green pull request on top of a failed commit would deploy that commit untested;
  - a fully green run tested this exact tree, as a change on top of this exact parent tree. Pull request runs test
    GitHub's merge commit, not the head, and `nx affected` covers only the difference from their base, so preflight
    records both trees as the `tested-tree-<tree>-base-<base tree>` artifact. Matching the tree alone is not enough: if
    main moved and moved back, a change that was already in the run's base was never covered by that run.
Anything else, including any failure here, prints nothing and the push takes the full path.
"""

import importlib.util
import json
import os
from pathlib import Path
import sys
import time

spec = importlib.util.spec_from_file_location("workflow_baseline", Path(__file__).with_name("workflow-baseline.py"))
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)

# deploy-gate proves every lane passed; a bundle job proves the run took the full path, not the docs-only one.
REQUIRED_JOBS = {"build", "test", "deploy-gate", "app-bundle-production"}
# GitHub can take a moment to link a fresh merge commit to its pull request.
LOOKUP_ATTEMPTS = 3
LOOKUP_DELAY_SECONDS = 5


def merged_pull(sha):
    repository = os.environ["GITHUB_REPOSITORY"]
    for attempt in range(LOOKUP_ATTEMPTS):
        pulls = [
            pull
            for pull in json.loads(baseline.api(f"/commits/{sha}/pulls"))
            if pull.get("merge_commit_sha") == sha
            and pull.get("merged_at")
            and pull["base"]["ref"] == "main"
            and (pull["head"].get("repo") or {}).get("full_name") == repository
        ]
        if len(pulls) == 1:
            return pulls[0]
        if attempt + 1 < LOOKUP_ATTEMPTS:
            time.sleep(LOOKUP_DELAY_SECONDS)
    return None


def tree_of(sha):
    return json.loads(baseline.api(f"/git/commits/{sha}"))["tree"]["sha"]


def tested(run_id, record):
    artifacts = json.loads(baseline.api(f"/actions/runs/{run_id}/artifacts?name={record}")).get("artifacts", [])
    return any(artifact.get("name") == record and not artifact.get("expired") for artifact in artifacts)


def verified_run(sha):
    commit = json.loads(baseline.api(f"/git/commits/{sha}"))
    parents = commit.get("parents") or []
    if not parents or parents[0]["sha"] != baseline.latest("ci"):
        return None
    pull = merged_pull(sha)
    if pull is None:
        return None
    head = pull["head"]["sha"]
    record = f"tested-tree-{commit['tree']['sha']}-base-{tree_of(parents[0]['sha'])}"
    repository = os.environ["GITHUB_REPOSITORY"]
    runs = json.loads(
        baseline.api(f"/actions/workflows/ci.yml/runs?head_sha={head}&event=pull_request&status=success&per_page=20")
    ).get("workflow_runs", [])
    for run in runs:
        if run.get("head_sha") != head or (run.get("head_repository") or {}).get("full_name") != repository:
            continue
        if not tested(run["id"], record):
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
    except Exception as error:  # noqa: BLE001 - any failure here only means the push runs in full.
        print(f"::notice::No verdict reuse: {type(error).__name__}", file=sys.stderr)
    print(result or "")
