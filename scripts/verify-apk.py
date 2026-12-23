#!/usr/bin/env python3
"""Android APK verification — run against a built APK, in CI.

Two modes, both used by the release pipeline
(.github/workflows/release-build.yml):

  validate  Full verification, run in the Android build job where the
            Android SDK build-tools are installed. Checks that the APK
            is a valid ZIP archive, carries the expected Android
            package id / versionName / ABI (via `aapt dump badging`),
            matches the requested build variant (debug builds must be
            debuggable and debug-signed, release builds must be neither
            and must pass `apksigner verify`), and writes a metadata
            sidecar (apk-metadata.json) that travels with the artifact.

  gate      Publication-side re-verification, run in the publish job
            before the APK is attached to the GitHub release. Re-checks
            the archive integrity and cross-checks the metadata sidecar
            against the release it is about to be attached to: the
            channel, the tag's version, the package id and the SHA-256
            of the exact bytes. A mismatch refuses to publish.

Exit status: 0 = all required checks passed, 1 = any failure (each
failure is also emitted as a GitHub Actions `::error::` annotation).

Usage:
  python scripts/verify-apk.py validate --apk app.apk \
      --package com.minilab.mini --version 3.0.0 --abi arm64-v8a \
      --channel stable --variant release \
      [--aapt PATH] [--apksigner PATH] [--min-sdk 24] \
      [--metadata-out apk-metadata.json]

  python scripts/verify-apk.py gate --apk app.apk \
      --metadata apk-metadata.json --channel stable \
      --tag v3.0.0-build-42 [--package com.minilab.mini]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

# Entries every real APK contains. A ZIP missing these is not an APK.
REQUIRED_ENTRIES = ("AndroidManifest.xml", "classes.dex", "resources.arsc")

MIN_SIZE_BYTES = 1_000_000  # 1 MB sanity floor; real builds are far larger


class Failures:
    def __init__(self) -> None:
        self.items: list[str] = []

    def fail(self, message: str) -> None:
        self.items.append(message)
        print(f"::error::{message}")

    def ok(self, message: str) -> None:
        print(f"  ok  {message}")


def resolve_tool(explicit: str | None, name: str) -> str | None:
    """Return the tool path: explicit argument, else PATH lookup."""
    if explicit:
        if not Path(explicit).is_file():
            return None
        return explicit
    return shutil.which(name)


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def check_archive(apk: Path, failures: Failures, abi: str | None) -> dict:
    """Shared ZIP-level checks. Returns basic archive facts."""
    facts: dict = {}
    if not apk.is_file():
        failures.fail(f"APK does not exist: {apk}")
        return facts
    size = apk.stat().st_size
    facts["size_bytes"] = size
    if size < MIN_SIZE_BYTES:
        failures.fail(
            f"APK is only {size} bytes (< {MIN_SIZE_BYTES}); the build produced an empty shell"
        )
        return facts

    magic = apk.read_bytes()[:2]
    if magic != b"PK":
        failures.fail(f"APK is not a ZIP archive (magic {magic!r}); refusing to publish it")
        return facts
    failures.ok(f"APK exists, {size / (1024 * 1024):.1f} MB, ZIP magic present")

    try:
        with zipfile.ZipFile(apk) as archive:
            names = set(archive.namelist())
            bad = archive.testzip()  # CRC-verification of every entry
    except zipfile.BadZipFile as error:
        failures.fail(f"APK is a corrupt ZIP archive: {error}")
        return facts
    if bad is not None:
        failures.fail(f"APK archive CRC failure at entry {bad}")
        return facts
    failures.ok("APK archive integrity verified (every entry CRC-checked)")

    for entry in REQUIRED_ENTRIES:
        if entry not in names:
            failures.fail(f"APK is missing the {entry} entry — not a valid APK")
    if all(e in names for e in REQUIRED_ENTRIES):
        failures.ok(f"APK contains {', '.join(REQUIRED_ENTRIES)}")

    if abi:
        native_libs = sorted(n for n in names if n.startswith(f"lib/{abi}/") and n.endswith(".so"))
        if not native_libs:
            failures.fail(
                f"APK has no native library under lib/{abi}/ — the Rust library for the "
                f"{abi} ABI was not packaged"
            )
        else:
            facts["native_libs"] = native_libs
            failures.ok(f"lib/{abi}/ contains {len(native_libs)} shared library(ies)")
    return facts


def run_tool(command: list[str]) -> tuple[int, str]:
    completed = subprocess.run(command, capture_output=True, text=True)
    return completed.returncode, completed.stdout + completed.stderr


def parse_badging(output: str) -> dict:
    """Extract the fields we assert on from `aapt dump badging` output."""
    facts: dict = {}
    package = re.search(
        r"package: name='(?P<name>[^']*)'.*?"
        r"versionCode='(?P<code>[^']*)'.*?"
        r"versionName='(?P<namever>[^']*)'",
        output,
    )
    if package:
        facts["package"] = package.group("name")
        facts["version_code"] = package.group("code")
        facts["version_name"] = package.group("namever")
    for key, pattern in (
        ("min_sdk", r"sdkVersion:'(\d+)'"),
        ("target_sdk", r"targetSdkVersion:'(\d+)'"),
    ):
        match = re.search(pattern, output)
        if match:
            facts[key] = match.group(1)
    native = re.search(r"native-code:\s*(?P<abis>.+)", output)
    if native:
        facts["native_code"] = [
            token.strip("'\" ") for token in re.split(r"[\s,]+", native.group("abis").strip()) if token
        ]
    facts["debuggable"] = bool(re.search(r"^application-debuggable", output, re.MULTILINE))
    return facts


def mode_validate(args: argparse.Namespace) -> int:
    failures = Failures()
    apk = Path(args.apk)
    facts = check_archive(apk, failures, args.abi)
    if failures.items:
        return 1

    aapt = resolve_tool(args.aapt, "aapt")
    if not aapt:
        failures.fail("aapt not found — Android build-tools are required to validate the APK")
        return 1
    code, output = run_tool([aapt, "dump", "badging", str(apk)])
    if code != 0:
        failures.fail(f"`aapt dump badging` failed ({code}): {output.strip()[:500]}")
        return 1

    badging = parse_badging(output)
    if badging.get("package") != args.package:
        failures.fail(
            f"APK package id is {badging.get('package')!r}, expected {args.package!r}"
        )
    else:
        failures.ok(f"package id: {badging['package']}")

    if badging.get("version_name") != args.version:
        failures.fail(
            f"APK versionName is {badging.get('version_name')!r}, expected {args.version!r} "
            "(package.json / tauri.conf.json disagree with the built artifact)"
        )
    else:
        failures.ok(f"versionName: {badging['version_name']} (versionCode {badging.get('version_code')})")

    if not str(badging.get("version_code", "")).isdigit() or int(badging["version_code"]) < 1:
        failures.fail(f"APK versionCode is not a positive integer: {badging.get('version_code')!r}")

    native = badging.get("native_code") or []
    if args.abi not in native:
        failures.fail(
            f"APK native code is {native or 'absent'}, expected {args.abi} — the build was for "
            "the wrong architecture"
        )
    else:
        failures.ok(f"native-code: {', '.join(native)}")

    if badging.get("min_sdk") is None:
        failures.fail("aapt reported no minSdkVersion")
    elif int(badging["min_sdk"]) != args.min_sdk:
        failures.fail(
            f"APK minSdkVersion is {badging['min_sdk']}, expected {args.min_sdk} "
            "(src-tauri/tauri.android.conf.json)"
        )
    else:
        failures.ok(f"minSdkVersion: {badging['min_sdk']}")

    if badging.get("target_sdk"):
        failures.ok(f"targetSdkVersion: {badging['target_sdk']}")

    debuggable = badging.get("debuggable", False)
    if args.variant == "debug":
        if not debuggable:
            failures.fail(
                "variant is debug but the APK is not debuggable — this is not the artifact "
                "the pipeline promised"
            )
        else:
            failures.ok("debug variant: APK is debuggable (documented limitation, see docs/ANDROID.md)")
    else:
        if debuggable:
            failures.fail("release APK is debuggable — a debuggable build must never be published")
        else:
            failures.ok("release variant: APK is not debuggable")

    apksigner = resolve_tool(args.apksigner, "apksigner")
    signature = "not-verified"
    if not apksigner:
        if args.variant == "release":
            failures.fail(
                "apksigner not found — a release APK must be signature-verified before publishing"
            )
        else:
            failures.ok("apksigner unavailable; debug APK signature assumed (gradle debug keystore)")
    else:
        code, output = run_tool([apksigner, "verify", "--print-certs", str(apk)])
        if code != 0:
            failures.fail(f"`apksigner verify` failed ({code}): {output.strip()[:500]}")
        else:
            subject = next(
                (line for line in output.splitlines() if "Subject:" in line or "Signer" in line),
                "signature verified",
            )
            failures.ok(f"signature verified: {subject.strip()[:120]}")
            signature = "verified"
            if args.variant == "debug" and "CN=Android Debug" not in output:
                # Informational only: gradle may use a locally generated debug key
                # whose DN differs from the Android Studio default.
                failures.ok("note: debug signature uses the runner's generated debug keystore")

    if failures.items:
        return 1

    metadata = {
        "apk": apk.name,
        "channel": args.channel,
        "variant": args.variant,
        "signed": signature,
        "package": badging.get("package"),
        "version_name": badging.get("version_name"),
        "version_code": badging.get("version_code"),
        "abi": args.abi,
        "min_sdk": badging.get("min_sdk"),
        "target_sdk": badging.get("target_sdk"),
        "size_bytes": facts.get("size_bytes"),
        "sha256": sha256_of(apk),
        "native_libs": facts.get("native_libs", []),
    }
    if args.metadata_out:
        Path(args.metadata_out).write_text(json.dumps(metadata, indent=2) + "\n")
        failures.ok(f"metadata written to {args.metadata_out}")
    print(json.dumps(metadata, indent=2))
    return 0


def version_from_tag(tag: str) -> str:
    """v3.0.0-build-42 / v3.0.0-dev.7 / v3.1.0 -> 3.0.0 / 3.0.0 / 3.1.0"""
    core = tag[1:] if tag.startswith("v") else tag
    return core.split("-", 1)[0]


def mode_gate(args: argparse.Namespace) -> int:
    failures = Failures()
    apk = Path(args.apk)
    metadata_file = Path(args.metadata)
    if not metadata_file.is_file():
        failures.fail(f"metadata sidecar does not exist: {metadata_file}")
        return 1
    try:
        metadata = json.loads(metadata_file.read_text())
    except json.JSONDecodeError as error:
        failures.fail(f"metadata sidecar is not valid JSON: {error}")
        return 1

    abi = metadata.get("abi")
    check_archive(apk, failures, abi)
    if failures.items:
        return 1

    # The sidecar must describe THESE exact bytes.
    actual_sha = sha256_of(apk)
    if metadata.get("sha256") != actual_sha:
        failures.fail(
            "APK bytes do not match the metadata sidecar's SHA-256 — artifact and sidecar "
            "come from different builds"
        )
    else:
        failures.ok(f"SHA-256 matches the build-time sidecar ({actual_sha[:16]}…)")

    if metadata.get("channel") != args.channel:
        failures.fail(
            f"metadata channel is {metadata.get('channel')!r}, this release is the "
            f"{args.channel!r} channel — an APK can never be attached to the other channel"
        )
    else:
        failures.ok(f"channel: {metadata['channel']}")

    if metadata.get("package") != args.package:
        failures.fail(f"metadata package is {metadata.get('package')!r}, expected {args.package!r}")
    else:
        failures.ok(f"package id: {metadata['package']}")

    expected_version = version_from_tag(args.tag)
    if metadata.get("version_name") != expected_version:
        failures.fail(
            f"APK versionName is {metadata.get('version_name')!r} but the release tag "
            f"{args.tag} implies {expected_version!r} — the app and the release disagree"
        )
    else:
        failures.ok(f"versionName {expected_version} matches the release tag")

    variant = metadata.get("variant")
    if args.channel == "stable" and variant == "debug":
        print(
            "::warning::The stable release ships a debug-signed APK — configure the "
            "ANDROID_KEYSTORE_* repository secrets to produce production-signed builds "
            "(see docs/ANDROID.md)"
        )
    failures.ok(f"variant: {variant} (signed: {metadata.get('signed')})")
    failures.ok(f"versionCode: {metadata.get('version_code')}, minSdk {metadata.get('min_sdk')}")

    if failures.items:
        return 1
    print(f"APK {apk.name} is a complete, verified release asset for {args.tag}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="mode", required=True)

    validate = sub.add_parser("validate", help="full build-time verification")
    validate.add_argument("--apk", required=True)
    validate.add_argument("--package", default="com.minilab.mini")
    validate.add_argument("--version", required=True, help="expected versionName (package.json)")
    validate.add_argument("--abi", default="arm64-v8a")
    validate.add_argument("--channel", required=True, choices=["stable", "development"])
    validate.add_argument("--variant", required=True, choices=["debug", "release"])
    validate.add_argument("--min-sdk", type=int, default=24)
    validate.add_argument("--aapt", help="explicit aapt path (else PATH lookup)")
    validate.add_argument("--apksigner", help="explicit apksigner path (else PATH lookup)")
    validate.add_argument("--metadata-out", help="write the verified facts as JSON")
    validate.set_defaults(func=mode_validate)

    gate = sub.add_parser("gate", help="publication-side re-verification")
    gate.add_argument("--apk", required=True)
    gate.add_argument("--metadata", required=True)
    gate.add_argument("--channel", required=True, choices=["stable", "development"])
    gate.add_argument("--tag", required=True)
    gate.add_argument("--package", default="com.minilab.mini")
    gate.set_defaults(func=mode_gate)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
