#!/usr/bin/env python3
"""Print the CI run of the pull request a push to main already verified, or nothing.

A merge has nothing left to test only when both of these hold:
  - its parent's own push run went green. A pull request run covers its own diff (`nx affected`), so without this a green
    pull request on top of a failed commit would deploy that commit untested. A green push run covers earlier failed
    commits too: a full run tests from the last green push, a docs-only run classifies from it, and a reused run needs a
    green parent;
  - the newest run that tested this exact tree, as a change on top of this exact parent tree, passed deploy-gate and built
    the bundle. The jobs decide, not the run's own status: GitHub can complete a run minutes after its last job, and
    auto-merge does not wait for the jobs outside the gate. Pull request runs test
    GitHub's merge commit, not the head, and `nx affected` covers only the difference from their base, so preflight
    records both trees as the `tested-tree-<tree>-base-<base tree>` artifact. Matching the tree alone is not enough: if
    main moved and moved back, a change that was already in the run's base was never covered by that run.
Anything else, including any failure here, prints nothing and the push goes on to the docs-only check or the full path.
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


def no_reuse(reason):
    print(f"::notice::No verdict reuse: {reason}", file=sys.stderr)
    return None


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


def parent_verified(sha):
    repository = os.environ["GITHUB_REPOSITORY"]
    runs = json.loads(
        baseline.api(f"/actions/workflows/ci.yml/runs?head_sha={sha}&event=push&status=success&branch=main&per_page=20")
    ).get("workflow_runs", [])
    for run in runs:
        if (
            run.get("head_sha") != sha
            or run.get("head_branch") != "main"
            or run.get("event") != "push"
            or run.get("conclusion") != "success"
            or (run.get("head_repository") or {}).get("full_name") != repository
        ):
            continue
        jobs = baseline.pages(f"/actions/runs/{run['id']}/jobs?filter=latest", "jobs")
        if baseline.VERIFIED_PUSH_JOBS.issubset({job["name"] for job in jobs if job.get("conclusion") == "success"}):
            return True
    return False


def verified_run(sha):
    commit = json.loads(baseline.api(f"/git/commits/{sha}"))
    parents = commit.get("parents") or []
    if not parents:
        return no_reuse("the commit has no parent")
    if not parent_verified(parents[0]["sha"]):
        return no_reuse(f"parent {parents[0]['sha']} has no green push run")
    pull = merged_pull(sha)
    if pull is None:
        return no_reuse("no single merged pull request is linked to this commit")
    head = pull["head"]["sha"]
    record = f"tested-tree-{commit['tree']['sha']}-base-{tree_of(parents[0]['sha'])}"
    repository = os.environ["GITHUB_REPOSITORY"]
    runs = json.loads(
        baseline.api(f"/actions/workflows/ci.yml/runs?head_sha={head}&event=pull_request&per_page=20")
    ).get("workflow_runs", [])
    for run in runs:
        if run.get("head_sha") != head or (run.get("head_repository") or {}).get("full_name") != repository:
            continue
        if not tested(run["id"], record):
            continue
        # GitHub lists the newest run first: a later red run of this tree overrides an earlier green one.
        jobs = baseline.pages(f"/actions/runs/{run['id']}/jobs?filter=latest", "jobs")
        missing = REQUIRED_JOBS - {job["name"] for job in jobs if job.get("conclusion") == "success"}
        if missing:
            return no_reuse(f"run {run['id']} did not pass {', '.join(sorted(missing))}")
        return run["id"]
    return no_reuse(f"no run of {head} tested this tree on this base ({record})")


if __name__ == "__main__":
    result = None
    try:
        if len(sys.argv) == 2:
            result = verified_run(sys.argv[1])
    except Exception as error:  # noqa: BLE001 - any failure here only means the push runs in full.
        print(f"::notice::No verdict reuse: {type(error).__name__}", file=sys.stderr)
    print(result or "")
