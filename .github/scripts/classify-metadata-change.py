#!/usr/bin/env python3
"""Conservatively identify changes that need none of the application checks.

Two kinds qualify:
- documentation only: the app bundles, unit tests and browser lanes read none of these files (docs/testing-workflow.md),
  so such a change has no application checks to run or anything to deploy. CI still lints the SpecScore tree.
- the Incidentius landing only (`landings/incidentius/**`, optionally with documentation): no app project imports, builds
  or tests those files, so CI runs only the landing's own test and lint (ci.yml `test` job). Its shared inputs
  (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `nx.json`, the root ESLint config) are outside the landing
  directory, so a change to any of them stays full.
Anything else is a full change.
"""

import re
import subprocess
import sys

DOCS = re.compile(rb"(?:docs/.+|spec/.+|[^/]+)\.md\Z")
INCIDENTIUS = re.compile(rb"landings/incidentius/.+")
REGULAR = {b"000000", b"100644"}
LANDING_ONLY = "incidentius-only"


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)


def classify(base, head, allow_landing=False):
    """None for documentation only; LANDING_ONLY (with allow_landing) for the Incidentius landing; else the reason."""
    if not re.fullmatch(r"[0-9a-fA-F]{40}", base) or not re.fullmatch(r"[0-9a-fA-F]{40}", head) or base == head:
        return "invalid or empty revision range"
    try:
        if git("rev-parse", "--verify", f"{base}^{{commit}}").strip().decode() != base.lower():
            return "missing base commit"
        if git("rev-parse", "--verify", f"{head}^{{commit}}").strip().decode() != head.lower():
            return "missing head commit"
        if subprocess.run(["git", "merge-base", "--is-ancestor", base, head], check=False).returncode:
            return "base is not an ancestor of head"
        changes = git("diff", "--raw", "-z", "--no-ext-diff", "--no-renames", base, head).split(b"\0")
        if changes == [b""]:
            return "empty tree diff"
        if changes[-1] != b"" or (len(changes) - 1) % 2:
            return "malformed diff"
        landing = False
        for offset in range(0, len(changes) - 1, 2):
            raw, path = changes[offset:offset + 2]
            fields = raw.split()
            if len(fields) != 5 or fields[0].lstrip(b":") not in REGULAR or fields[1] not in REGULAR:
                return "non-regular file or mode change"
            if DOCS.fullmatch(path):
                continue
            if allow_landing and INCIDENTIUS.fullmatch(path):
                landing = True
                continue
            return "path is outside documentation and the Incidentius landing" if allow_landing else "path is outside documentation"
        return LANDING_ONLY if landing else None
    except (OSError, subprocess.CalledProcessError, UnicodeError, ValueError):
        return "Git revision inspection failed"


if __name__ == "__main__":
    reason = classify(*sys.argv[1:], allow_landing=True) if len(sys.argv) == 3 else "expected BASE and HEAD"
    print("metadata-only" if reason is None else reason if reason == LANDING_ONLY else f"full: {reason}")
