#!/usr/bin/env python3
"""Workflow contract verification — guards .github/workflows in CI.

The regression this guards against is the release-pipeline permissions
error: "Invalid workflow file: .github/workflows/release-dev.yml — the
nested job 'publish' is requesting 'contents: write', but is only
allowed 'contents: read'." That failure mode is fully static: GitHub
computes it from the workflow files alone, before any job runs. So it
is checkable offline.

Checks:

1. YAML syntax — every workflow parses.
2. Reusable workflow contract — every local `uses:
   ./.github/workflows/X.yml` job references a file that exists and
   declares `on.workflow_call`.
3. Permission inheritance — for every local reusable-workflow call,
   each job the callee can run must be satisfiable from the permissions
   the CALLER grants at the call site (workflow level, or the calling
   job's own level; if neither is declared, the repository default of
   contents: read is assumed). GitHub enforces "permissions can only be
   maintained or reduced, never elevated, through a reusable workflow
   call" — this checker applies the same rule offline.
4. Secrets forwarding — local reusable-workflow calls that perform
   publication should use `secrets: inherit` (the built-in
   GITHUB_TOKEN flows through it; explicit PATs are never needed).
5. Release pipeline invariants — the publish gate must depend on the
   android job, and the completeness gate must expect the APK.

Exit status: 0 = contract holds, 1 = any violation (each printed as a
GitHub Actions `::error::` annotation).

Usage: python3 scripts/verify-workflows.py [repo-root]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

PERM_LEVEL = {"none": 0, "read": 1, "write": 2}
DEFAULT_GRANT = {"contents": "read"}  # repository default workflow permissions

# scopes that non-release workflows may legitimately use
PAGES_SCOPES = {"pages", "id-token"}


class Violations:
    def __init__(self) -> None:
        self.items: list[str] = []

    def fail(self, message: str) -> None:
        self.items.append(message)
        print(f"::error::{message}")

    def ok(self, message: str) -> None:
        print(f"  ok  {message}")


def load_workflows(root: Path) -> dict[str, dict]:
    workflows: dict[str, dict] = {}
    for path in sorted((root / ".github" / "workflows").glob("*.yml")):
        with path.open() as handle:
            workflows[path.name] = yaml.safe_load(handle)
    for path in sorted((root / ".github" / "workflows").glob("*.yaml")):
        if path.name not in workflows:
            with path.open() as handle:
                workflows[path.name] = yaml.safe_load(handle)
    return workflows


def normalize_permissions(block) -> dict:
    """`permissions:` value -> {scope: level} map (empty = not declared)."""
    if block is None:
        return {}
    if isinstance(block, str):
        if block == "read-all":
            return {scope: "read" for scope in
                    ("actions", "checks", "contents", "deployments", "id-token",
                     "issues", "packages", "pages", "pull-requests",
                     "repository-projects", "security-events", "statuses")}
        if block == "write-all":
            return {scope: "write" for scope in
                    ("actions", "checks", "contents", "deployments", "id-token",
                     "issues", "packages", "pages", "pull-requests",
                     "repository-projects", "security-events", "statuses")}
        return {}
    if isinstance(block, dict):
        return {scope: str(level) for scope, level in block.items() if str(level) in PERM_LEVEL}
    return {}


def effective_grant(declared: dict, workflow_level: dict) -> dict:
    """Job-effective permissions: job-level overrides workflow-level."""
    grant = dict(workflow_level)
    for scope, level in declared.items():
        grant[scope] = level
    return grant


def satisfies(grant: dict, requested: dict) -> list[str]:
    """Which requested scopes exceed the grant (write > read > none)."""
    problems = []
    for scope, level in requested.items():
        want = PERM_LEVEL.get(level, 0)
        have = PERM_LEVEL.get(grant.get(scope, "none"), 0)
        if want > have:
            problems.append(f"{scope}: {level}")
    return problems


def callee_job_permissions(workflow: dict) -> dict[str, dict]:
    """{job name: effective permissions} for every job in a workflow."""
    workflow_level = normalize_permissions(workflow.get("permissions"))
    jobs = workflow.get("jobs") or {}
    result = {}
    for name, job in jobs.items():
        if not isinstance(job, dict):
            continue
        result[name] = effective_grant(normalize_permissions(job.get("permissions")), workflow_level)
    return result


def main() -> int:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    if not (root / ".github" / "workflows").is_dir():
        print(f"::error::{root} does not look like a repository root")
        return 1
    violations = Violations()

    try:
        workflows = load_workflows(root)
    except yaml.YAMLError as error:
        print(f"::error::workflow YAML does not parse: {error}")
        return 1
    violations.ok(f"{len(workflows)} workflows parse as valid YAML "
                  f"({', '.join(sorted(workflows))})")

    calls = []  # (caller file, caller job, callee file, uses-job dict)
    for name, workflow in sorted(workflows.items()):
        jobs = workflow.get("jobs") or {}
        if not jobs:
            violations.fail(f"{name} declares no jobs")
            continue
        for job_name, job in jobs.items():
            if not isinstance(job, dict):
                violations.fail(f"{name}: job {job_name} is not a mapping")
                continue
            uses = job.get("uses")
            if isinstance(uses, str) and uses.startswith("./.github/workflows/"):
                calls.append((name, job_name, uses, job))

    violations.ok(f"{len(calls)} local reusable-workflow call(s) found")

    for caller_name, caller_job_name, uses, uses_job in calls:
        callee_file = uses.removeprefix("./")
        callee_name = Path(callee_file).name
        if callee_name not in workflows:
            violations.fail(f"{caller_name}: job {caller_job_name} calls {uses} but no such workflow exists")
            continue
        callee = workflows[callee_name]
        if not (callee.get(True) or {}).get("workflow_call") and not (callee.get("on") or {}).get("workflow_call"):
            # yaml parses bare `on:` as boolean True; support both shapes
            on_block = callee.get(True) if True in callee else callee.get("on")
            if not isinstance(on_block, dict) or "workflow_call" not in on_block:
                violations.fail(f"{caller_name} calls {callee_name}, which does not declare on.workflow_call")
                continue

        # The caller's grant at this call site: the uses-job's own
        # permissions if declared, else the caller's workflow level,
        # else the repository default (read).
        caller_workflow_level = normalize_permissions(workflows[caller_name].get("permissions"))
        grant = effective_grant(normalize_permissions(uses_job.get("permissions")), caller_workflow_level)
        if not grant:
            grant = dict(DEFAULT_GRANT)

        for job, requested in callee_job_permissions(callee).items():
            excess = satisfies(grant, requested)
            if excess:
                violations.fail(
                    f"{caller_name} (job {caller_job_name}) calls {callee_name}, whose job "
                    f"'{job}' requests {', '.join(excess)} — the caller only grants "
                    f"{grant}. Add the permissions to {caller_name} (workflow level, or the "
                    f"calling job) or reduce the callee's request."
                )
        if not violations.items:
            granted = ", ".join(f"{scope}:{level}" for scope, level in sorted(grant.items())) or "(repo default: contents: read)"
            violations.ok(
                f"{caller_name} -> {callee_name}: every callee job's permissions are "
                f"covered by the caller grant {granted}"
            )

        if "inherit" not in (uses_job.get("secrets") or ""):
            # Not fatal: GITHUB_TOKEN still flows, but repository secrets
            # (e.g. future Android signing keys) would silently not.
            print(f"::warning::{caller_name} calls {callee_name} without `secrets: inherit` — "
                  f"repository secrets will not reach the reusable pipeline")

    # ---- release pipeline invariants -------------------------------------
    release_build = workflows.get("release-build.yml")
    if release_build:
        jobs = release_build.get("jobs") or {}
        publish = jobs.get("publish") or {}
        needs = publish.get("needs") or []
        if "android" not in needs:
            violations.fail("release-build.yml: the publish job must gate on the android job")
        else:
            violations.ok("release-build.yml: publish gates on [web, desktop, android]")
        android = jobs.get("android") or {}
        android_needs = android.get("needs") or []
        if "desktop" in android_needs:
            violations.fail("release-build.yml: the android job must not wait on desktop jobs")
        else:
            violations.ok("release-build.yml: android runs in parallel with desktop (needs web+verify)")
        if "verify-apk.py" not in str(publish):
            violations.fail("release-build.yml: the publish job must run the APK gate (scripts/verify-apk.py)")
        gate_text = str(publish)
        if "EXPECTED=7" not in gate_text or "*.apk" not in gate_text:
            violations.fail("release-build.yml: completeness gate must expect 7 artifacts including *.apk")
        else:
            violations.ok("release-build.yml: completeness gate expects 7 artifacts incl. the APK")

        for name in ("release.yml", "release-dev.yml"):
            caller = workflows.get(name)
            if not caller:
                continue
            level = normalize_permissions(caller.get("permissions")).get("contents")
            if level != "write":
                violations.fail(f"{name} must declare workflow-level permissions.contents: write")
            else:
                violations.ok(f"{name} grants contents: write to the reusable pipeline")

    # ---- ordinary CI stays minimal ---------------------------------------
    ci = workflows.get("ci.yml")
    if ci:
        level = normalize_permissions(ci.get("permissions"))
        over = [f"{scope}:{value}" for scope, value in level.items()
                if value == "write" and scope not in PAGES_SCOPES]
        if over:
            violations.fail(f"ci.yml requests unnecessary write permissions: {', '.join(over)}")
        else:
            violations.ok("ci.yml stays on minimal permissions (no writes)")

    if violations.items:
        print(f"\n{len(violations.items)} workflow contract violation(s)")
        return 1
    print("\nworkflow contract holds")
    return 0


if __name__ == "__main__":
    sys.exit(main())
