#!/usr/bin/env python3
"""Decide ci.yml's path-conditional lanes; prints `name=true|false` lines for $GITHUB_OUTPUT.

GitHub's `paths:` filter works per workflow, and a push to main starts one workflow, so these decisions live here.
Dependency-free so preflight can run it before pnpm installs. An unknown diff fails open: the lane runs.
"""

import fnmatch
import os
import subprocess

ADVENTUREWORKS = (
    "libs/datatug/main/src/lib/demo-sqlite/**",
    "libs/datatug/main/src/lib/ovdb/**",
    "libs/datatug/main/src/lib/pages/demo-sqlite/**",
    "libs/datatug/main/src/lib/queries/demo-sqlite-catalog.ts",
    "libs/datatug/main/src/lib/queries/demodb-ovdb.ts",
    "apps/datatug-app/e2e/demo-sqlite-adventureworks.spec.ts",
    "apps/datatug-app/e2e/helpers/demodb-*",
    "apps/datatug-app/e2e/fixtures/demodb/**",
    "apps/datatug-app/playwright.demo-sqlite-adventureworks.config.ts",
    "scripts/fetch-demodb-fixtures.mjs",
    "scripts/demodb-*.mjs",
    ".github/actions/block-demodb/**",
    ".github/scripts/ci-path-lanes.py",
    "package.json",
    "pnpm-lock.yaml",
)
POSTGRES_OVDB = (
    "libs/datatug/main/src/lib/ovdb/**",
    "libs/datatug/main/src/lib/demo-postgresql/**",
    "libs/datatug/main/src/lib/queries/demodb-ovdb.ts",
    "libs/datatug/main/src/lib/queries/hosted-demo-db-query.ts",
    "apps/datatug-app/e2e/demo-postgresql.spec.ts",
    "apps/datatug-app/e2e/helpers/demodb-*.ts",
    "apps/datatug-app/playwright.demo-postgresql.config.ts",
    "scripts/check-demo-postgresql-catalog.mjs",
    ".github/scripts/ci-path-lanes.py",
)
INCIDENTIUS = (
    "landings/incidentius/**",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "nx.json",
    ".github/workflows/deploy-incidentius.yml",
)


def matches(changed, patterns):
    """None means the change is unknown, which runs the lane."""
    if changed is None:
        return True
    return any(fnmatch.fnmatch(path, pattern) for path in changed for pattern in patterns)


def changed_paths(base, head):
    if not base or not head or set(base) == {"0"}:
        return None
    result = subprocess.run(
        ["git", "diff", "--name-only", "--no-renames", "-z", f"{base}...{head}"],
        capture_output=True,
        text=True,
    )
    return result.stdout.split("\0")[:-1] if result.returncode == 0 else None


def decide(event, live_lane, changed):
    return {
        # Pull requests keep their path-filtered AdventureWorks run; the live PostgreSQL API is never reached from one.
        "adventureworks": live_lane == "demo-sqlite-adventureworks"
        or (event in ("pull_request", "push") and matches(changed, ADVENTUREWORKS)),
        "postgres_ovdb": live_lane == "e2e-postgres-ovdb"
        or (event == "push" and matches(changed, POSTGRES_OVDB)),
        "incidentius": event == "push" and matches(changed, INCIDENTIUS),
    }


def main():
    event = os.environ.get("EVENT_NAME", "")
    if event == "pull_request":
        changed = changed_paths(os.environ.get("PR_BASE"), os.environ.get("PR_HEAD"))
    elif event == "push":
        changed = changed_paths(os.environ.get("PUSH_BEFORE"), "HEAD")
    else:
        changed = []
    for name, run in decide(event, os.environ.get("LIVE_LANE", ""), changed).items():
        print(f"{name}={'true' if run else 'false'}")


if __name__ == "__main__":
    main()
