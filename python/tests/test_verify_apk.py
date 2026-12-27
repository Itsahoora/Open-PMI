"""Tests for scripts/verify-apk.py — the Android APK release gate.

Two layers, both offline (no Android SDK needed):

* Unit tests for the release-tag parsing that binds an APK to a release.
* End-to-end subprocess tests of both modes (``validate`` and ``gate``)
  against a synthetic APK with fake ``aapt`` / ``apksigner`` tools, one
  happy path per mode plus every failure mode the gate must refuse:
  wrong package id, wrong version, wrong channel, tampered bytes
  (SHA-256 mismatch), corrupt archive, and a debuggable APK claiming to
  be a release build.

The real aapt/apksigner paths are exercised in the release workflow's
android job against the actual built APK; these tests pin the parsing
and refusal logic so the gate itself can never regress silently.

Run with: python -m pytest python/tests -q
"""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
VERIFY_APK = REPO_ROOT / "scripts" / "verify-apk.py"

_spec = importlib.util.spec_from_file_location("verify_apk", VERIFY_APK)
verify_apk = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(verify_apk)


def make_apk(path: Path) -> Path:
    """A structurally valid synthetic APK (>1 MB, arm64-v8a native lib)."""
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr("AndroidManifest.xml", "\x03\x00 synthetic binary manifest")
        archive.writestr("classes.dex", "dex\n035\x00" + "\x00" * 4096)
        archive.writestr("resources.arsc", "\x00" * 4096)
        archive.writestr(
            "lib/arm64-v8a/libopen_pmi_lib.so",
            "\x7fELF" + "\x00" * 1_200_000,
        )
    return path


def make_aapt(directory: Path, **overrides) -> Path:
    """A fake `aapt dump badging` that prints the configured facts."""
    facts = {
        "package": "com.minilab.mini",
        "version_name": "3.0.0",
        "version_code": "3000000",
        "min_sdk": "24",
        "target_sdk": "37",
        "native": "arm64-v8a",
        "debuggable": True,
        "exit_code": 0,
    }
    facts.update(overrides)
    badging = (
        f"package: name='{facts['package']}' versionCode='{facts['version_code']}' "
        f"versionName='{facts['version_name']}'\n"
        f"sdkVersion:'{facts['min_sdk']}'\n"
        f"targetSdkVersion:'{facts['target_sdk']}'\n"
        "application: label='Open-PMI'\n"
    )
    if facts["native"]:
        badging += f"native-code: {facts['native']}\n"
    if facts["debuggable"]:
        badging += "application-debuggable\n"
    script = directory / "aapt"
    script.write_text(
        "#!/usr/bin/env python3\n"
        "import sys\n"
        f"print({badging!r}, end='')\n"
        f"sys.exit({facts['exit_code']})\n"
    )
    script.chmod(0o755)
    return script


def make_apksigner(directory: Path, *, exit_code: int = 0) -> Path:
    script = directory / "apksigner"
    script.write_text(
        "#!/usr/bin/env python3\n"
        "import sys\n"
        "print('Signer #1 certificate DN: CN=Android Debug, O=Android, C=US')\n"
        f"sys.exit({exit_code})\n"
    )
    script.chmod(0o755)
    return script


def run_verify(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(VERIFY_APK), *args],
        capture_output=True,
        text=True,
        cwd=REPO_ROOT,
    )


# ---- unit: release tag binding --------------------------------------------


@pytest.mark.parametrize(
    ("tag", "expected"),
    [
        ("v3.0.0-build-42", "3.0.0"),
        ("v3.0.0-dev.7", "3.0.0"),
        ("v3.1.0", "3.1.0"),
        ("v0.2.0-build-4", "0.2.0"),
    ],
)
def test_version_from_tag(tag: str, expected: str) -> None:
    assert verify_apk.version_from_tag(tag) == expected


# ---- validate mode ---------------------------------------------------------


def test_validate_passes_and_writes_metadata(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "Open-PMI-android-dev.apk")
    aapt = make_aapt(tmp_path)
    apksigner = make_apksigner(tmp_path)
    metadata = tmp_path / "apk-metadata.json"

    result = run_verify(
        "validate",
        "--apk", str(apk),
        "--version", "3.0.0",
        "--channel", "development",
        "--variant", "debug",
        "--aapt", str(aapt),
        "--apksigner", str(apksigner),
        "--metadata-out", str(metadata),
    )
    assert result.returncode == 0, result.stdout + result.stderr

    facts = json.loads(metadata.read_text())
    assert facts["package"] == "com.minilab.mini"
    assert facts["version_name"] == "3.0.0"
    assert facts["version_code"] == "3000000"
    assert facts["abi"] == "arm64-v8a"
    assert facts["channel"] == "development"
    assert facts["variant"] == "debug"
    assert facts["signed"] == "verified"
    assert facts["size_bytes"] == apk.stat().st_size
    assert len(facts["sha256"]) == 64
    assert facts["native_libs"] == ["lib/arm64-v8a/libopen_pmi_lib.so"]


def test_validate_rejects_wrong_package(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    aapt = make_aapt(tmp_path, package="com.evil.imposter")
    apksigner = make_apksigner(tmp_path)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1
    assert "com.evil.imposter" in result.stdout


def test_validate_rejects_wrong_version(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    aapt = make_aapt(tmp_path, version_name="2.9.9")
    apksigner = make_apksigner(tmp_path)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1
    assert "2.9.9" in result.stdout


def test_validate_rejects_debuggable_release(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    aapt = make_aapt(tmp_path, debuggable=True)
    apksigner = make_apksigner(tmp_path)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "release",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1
    assert "debuggable" in result.stdout


def test_validate_rejects_wrong_abi(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    aapt = make_aapt(tmp_path, native="armeabi-v7a")
    apksigner = make_apksigner(tmp_path)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1
    assert "armeabi-v7a" in result.stdout


def test_validate_rejects_corrupt_archive(tmp_path: Path) -> None:
    apk = tmp_path / "app.apk"
    apk.write_bytes(b"PK\x03\x04 this is not really a zip archive at all" + b"\x00" * 1_200_000)
    aapt = make_aapt(tmp_path)
    apksigner = make_apksigner(tmp_path)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1


def test_validate_rejects_missing_tools(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(tmp_path / "does-not-exist"),
    )
    assert result.returncode == 1
    assert "aapt" in result.stdout


def test_validate_rejects_failing_apksigner(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "app.apk")
    aapt = make_aapt(tmp_path)
    apksigner = make_apksigner(tmp_path, exit_code=1)
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "stable", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
    )
    assert result.returncode == 1
    assert "apksigner verify" in result.stdout


# ---- gate mode -------------------------------------------------------------


def gate_fixture(tmp_path: Path, **overrides):
    apk = make_apk(tmp_path / "Open-PMI-android-dev.apk")
    aapt = make_aapt(tmp_path, **overrides)
    apksigner = make_apksigner(tmp_path)
    metadata = tmp_path / "apk-metadata.json"
    result = run_verify(
        "validate", "--apk", str(apk), "--version", "3.0.0",
        "--channel", "development", "--variant", "debug",
        "--aapt", str(aapt), "--apksigner", str(apksigner),
        "--metadata-out", str(metadata),
    )
    assert result.returncode == 0, result.stdout + result.stderr
    return apk, metadata


def test_gate_passes(tmp_path: Path) -> None:
    apk, metadata = gate_fixture(tmp_path)
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "development", "--tag", "v3.0.0-dev.12",
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "verified release asset" in result.stdout


def test_gate_rejects_wrong_channel(tmp_path: Path) -> None:
    apk, metadata = gate_fixture(tmp_path)
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "stable", "--tag", "v3.0.0-build-12",
    )
    assert result.returncode == 1
    assert "channel" in result.stdout


def test_gate_rejects_version_tag_mismatch(tmp_path: Path) -> None:
    apk, metadata = gate_fixture(tmp_path)
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "development", "--tag", "v3.1.0-dev.1",
    )
    assert result.returncode == 1
    assert "release disagree" in result.stdout


def test_gate_rejects_tampered_bytes(tmp_path: Path) -> None:
    apk, metadata = gate_fixture(tmp_path)
    # Same archive, different bytes: flip content after the metadata was
    # recorded (a rebuild with identical structure but different bytes).
    with zipfile.ZipFile(apk, "a") as archive:
        archive.writestr("extra.txt", "tampered")
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "development", "--tag", "v3.0.0-dev.12",
    )
    assert result.returncode == 1
    assert "SHA-256" in result.stdout


def test_gate_rejects_missing_metadata(tmp_path: Path) -> None:
    apk = make_apk(tmp_path / "Open-PMI-android-dev.apk")
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(tmp_path / "nope.json"),
        "--channel", "development", "--tag", "v3.0.0-dev.12",
    )
    assert result.returncode == 1
    assert "metadata" in result.stdout


def test_gate_warns_but_allows_debug_on_stable(tmp_path: Path) -> None:
    # An unsigned-repo stable release ships the debug APK: allowed, but
    # loudly annotated so nobody mistakes it for production-signed.
    apk, metadata = gate_fixture(tmp_path)
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "stable", "--tag", "v3.0.0-build-12",
    )
    # channel mismatch: metadata says development — re-gate as stable first
    assert result.returncode == 1  # wrong channel is refused
    metadata_data = json.loads(metadata.read_text())
    metadata_data["channel"] = "stable"
    metadata.write_text(json.dumps(metadata_data))
    result = run_verify(
        "gate", "--apk", str(apk), "--metadata", str(metadata),
        "--channel", "stable", "--tag", "v3.0.0-build-12",
    )
    assert result.returncode == 0
    assert "::warning::" in result.stdout
