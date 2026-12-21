"""Tests for tools/fetch_ort.py.

Two layers:

* Offline unit tests cover the archive-name/version mapping, the SHA-256
  pin table and the binary architecture verification. These run always
  and encode the release-build regression: ONNX Runtime 1.31.0 has no
  macOS x86_64 archive, so the macOS Intel target must pin 1.23.2.
* Network integration tests (``OPEN_PMI_ORT_INTEGRATION=1``) download the
  pinned release archives and verify both their checksum and that the
  extracted library really contains machine code for the target CPU.
  CI sets the variable; local runs skip the downloads by default.

Run with: python -m pytest python/tests -q
"""

from __future__ import annotations

import hashlib
import os
import struct
import sys
import tarfile
import tempfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "tools"))

import fetch_ort  # noqa: E402


def integration_enabled() -> bool:
    return os.environ.get("OPEN_PMI_ORT_INTEGRATION") == "1"


# --------------------------------------------------------------------------
# Offline: version strategy (the 404 regression)
# --------------------------------------------------------------------------


def test_macos_intel_pins_1_23_2():
    """1.31.0 publishes no osx-x86_64 archive (HTTP 404) — the pinned
    default for that target must be 1.23.2."""
    assert fetch_ort.DEFAULT_VERSIONS["osx-x86_64"] == "1.23.2"


def test_other_desktop_targets_stay_on_1_31_0():
    assert fetch_ort.DEFAULT_VERSIONS["osx-arm64"] == "1.31.0"
    assert fetch_ort.DEFAULT_VERSIONS["linux-x64"] == "1.31.0"
    assert fetch_ort.DEFAULT_VERSIONS["win-x64"] == "1.31.0"


def test_no_default_for_unpublished_win_x86():
    """ONNX Runtime stopped publishing 32-bit Windows archives; the
    mapping must not offer a default that can only 404."""
    assert "win-x86" not in fetch_ort.DEFAULT_VERSIONS


def test_release_matrix_versions_are_pinned():
    """Every (target, version) pair the release workflow fetches must have
    a SHA-256 pin — see .github/workflows/release.yml."""
    matrix = [
        ("linux-x64", "1.31.0"),
        ("osx-arm64", "1.31.0"),
        ("osx-x86_64", "1.23.2"),
    ]
    for target, version in matrix:
        assert (target, version) in fetch_ort.ARCHIVE_SHA256, (target, version)


def test_every_default_version_is_checksum_pinned():
    for target, version in fetch_ort.DEFAULT_VERSIONS.items():
        assert (target, version) in fetch_ort.ARCHIVE_SHA256, (target, version)


def test_pinned_checksums_are_sha256_hex():
    for (target, version), digest in fetch_ort.ARCHIVE_SHA256.items():
        assert len(digest) == 64 and all(c in "0123456789abcdef" for c in digest), (
            target,
            version,
        )


# --------------------------------------------------------------------------
# Offline: names, URLs, target triples
# --------------------------------------------------------------------------


def test_archive_names():
    assert (
        fetch_ort.archive_name("1.23.2", "osx-x86_64")
        == "onnxruntime-osx-x86_64-1.23.2.tgz"
    )
    assert fetch_ort.archive_name("1.31.0", "osx-arm64") == "onnxruntime-osx-arm64-1.31.0.tgz"
    assert fetch_ort.archive_name("1.31.0", "win-x64") == "onnxruntime-win-x64-1.31.0.zip"


def test_archive_url_format():
    assert fetch_ort.archive_url("1.23.2", "osx-x86_64") == (
        "https://github.com/microsoft/onnxruntime/releases/download/"
        "v1.23.2/onnxruntime-osx-x86_64-1.23.2.tgz"
    )


def test_target_triples_map_to_archive_targets():
    assert fetch_ort.detect_target("x86_64-apple-darwin") == ("darwin", "x86_64")
    assert fetch_ort.detect_target("aarch64-apple-darwin") == ("darwin", "arm64")
    assert fetch_ort.detect_target("x86_64-unknown-linux-gnu") == ("linux", "x86_64")
    assert fetch_ort.detect_target("x86_64-pc-windows-msvc") == ("windows", "AMD64")


def test_unknown_target_triple_is_rejected():
    with pytest.raises(SystemExit):
        fetch_ort.detect_target("sparc64-unknown-unknown")


# --------------------------------------------------------------------------
# Offline: checksum verification
# --------------------------------------------------------------------------


def test_sha256_of_matches_hashlib(tmp_path):
    blob = tmp_path / "archive.bin"
    blob.write_bytes(b"open-pmi fetch_ort checksum probe" * 1024)
    assert fetch_ort.sha256_of(blob) == hashlib.sha256(blob.read_bytes()).hexdigest()


def test_verify_archive_accepts_pinned_hash(tmp_path, monkeypatch, capsys):
    blob = tmp_path / "onnxruntime-osx-x86_64-1.23.2.tgz"
    blob.write_bytes(b"fake archive body")
    digest = hashlib.sha256(blob.read_bytes()).hexdigest()
    monkeypatch.setattr(fetch_ort, "ARCHIVE_SHA256", {("osx-x86_64", "1.23.2"): digest})
    fetch_ort.verify_archive(blob, "osx-x86_64", "1.23.2")  # must not raise
    assert "SHA-256 verified" in capsys.readouterr().out


def test_verify_archive_rejects_mismatch(tmp_path, monkeypatch):
    blob = tmp_path / "onnxruntime-osx-x86_64-1.23.2.tgz"
    blob.write_bytes(b"tampered archive body")
    monkeypatch.setattr(fetch_ort, "ARCHIVE_SHA256", {("osx-x86_64", "1.23.2"): "0" * 64})
    with pytest.raises(SystemExit, match="SHA-256 mismatch"):
        fetch_ort.verify_archive(blob, "osx-x86_64", "1.23.2")


def test_verify_archive_allows_unpinned_with_notice(tmp_path, monkeypatch, capsys):
    blob = tmp_path / "onnxruntime-linux-x64-9.9.9.tgz"
    blob.write_bytes(b"future release")
    monkeypatch.setattr(fetch_ort, "ARCHIVE_SHA256", {})
    fetch_ort.verify_archive(blob, "linux-x64", "9.9.9")  # must not raise
    assert "no SHA-256 pin" in capsys.readouterr().out


# --------------------------------------------------------------------------
# Offline: binary architecture verification
# --------------------------------------------------------------------------


def macho(cputype: int) -> bytes:
    return struct.pack("<IIIIII", 0xFEEDFACF, cputype, 0, 0, 0, 0)


def fat(cputypes: list[int]) -> bytes:
    header = struct.pack(">II", 0xCAFEBABE, len(cputypes))
    for cpu in cputypes:
        header += struct.pack(">IIIII", cpu, 0, 0, 0, 0)
    return header


def elf(machine: int) -> bytes:
    # e_ident is 16 bytes; e_type at 16, e_machine at 18.
    return b"\x7fELF" + b"\x00" * 12 + struct.pack("<HH", 2, machine)


def pe(machine: int) -> bytes:
    blob = bytearray(b"MZ" + b"\x00" * 0x3E)
    blob[0x3C:0x40] = struct.pack("<I", 0x40)  # e_lfanew -> PE header at 0x40
    blob += b"PE\x00\x00" + struct.pack("<HH", machine, 0x8664)
    return bytes(blob)


def arch_file(data: bytes, tmp: Path | None = None) -> Path:
    if tmp is not None:
        path = tmp / "library.bin"
        path.write_bytes(data)
        return path
    handle, name = tempfile.mkstemp(suffix=".bin")
    path = Path(name)
    with os.fdopen(handle, "wb") as file:
        file.write(data)
    return path


def test_library_arch_detects_macho():
    assert fetch_ort.library_arch(arch_file(macho(0x01000007))) == "x86_64"
    assert fetch_ort.library_arch(arch_file(macho(0x0100000C))) == "arm64"


def test_library_arch_detects_fat_and_slices():
    universal = arch_file(fat([0x01000007, 0x0100000C]))
    assert fetch_ort.library_arch(universal) == "universal[x86_64,arm64]"


def test_library_arch_detects_elf_and_pe():
    assert fetch_ort.library_arch(arch_file(elf(62))) == "x86_64"
    assert fetch_ort.library_arch(arch_file(pe(0x8664))) == "x86_64"


def test_library_arch_rejects_garbage():
    assert fetch_ort.library_arch(arch_file(b"not a binary at all")) == "unknown"


def test_verify_library_arch_accepts_matching(tmp_path):
    x64 = arch_file(macho(0x01000007), tmp_path)
    fetch_ort.verify_library_arch(x64, "x86_64")  # must not raise


def test_verify_library_arch_accepts_universal_slice(tmp_path):
    universal = arch_file(fat([0x01000007, 0x0100000C]), tmp_path)
    fetch_ort.verify_library_arch(universal, "x86_64")  # x86_64 slice present


def test_verify_library_arch_rejects_wrong_arch(tmp_path):
    arm64 = arch_file(macho(0x0100000C), tmp_path)
    with pytest.raises(SystemExit, match="wrong architecture"):
        fetch_ort.verify_library_arch(arm64, "x86_64")


def test_verify_library_arch_rejects_universal_without_slice(tmp_path):
    arm_only = arch_file(fat([0x0100000C]), tmp_path)
    with pytest.raises(SystemExit):
        fetch_ort.verify_library_arch(arm_only, "x86_64")


# --------------------------------------------------------------------------
# Network integration: fetch pinned archives, verify hash + real CPU code
# (CI sets OPEN_PMI_ORT_INTEGRATION=1; skipped locally by default)
# --------------------------------------------------------------------------


@pytest.fixture(scope="module")
def fetched_archive():
    """Download one pinned archive per (target, version), cached per module."""
    cache: dict[tuple[str, str], Path] = {}

    def _fetch(target: str, version: str) -> Path:
        key = (target, version)
        if key not in cache:
            cache[key] = fetch_ort.download(version, target)
        return cache[key]

    return _fetch


@pytest.mark.skipif(not integration_enabled(), reason="set OPEN_PMI_ORT_INTEGRATION=1")
def test_fetch_macos_intel_1_23_2_archive(fetched_archive):
    """The exact archive the macOS x64 release fetches: downloads, passes
    its pinned SHA-256, and extracts an x86_64 dylib."""
    archive = fetched_archive("osx-x86_64", "1.23.2")
    assert archive.name == "onnxruntime-osx-x86_64-1.23.2.tgz"
    assert (
        fetch_ort.sha256_of(archive)
        == "d10359e16347b57d9959f7e80a225a5b4a66ed7d7e007274a15cae86836485a6"
    )
    library, _ = fetch_ort.extract_library(archive, "darwin")
    assert library.name == "libonnxruntime.dylib"
    assert fetch_ort.verify_library_arch(library, "x86_64") == "x86_64"


@pytest.mark.skipif(not integration_enabled(), reason="set OPEN_PMI_ORT_INTEGRATION=1")
def test_fetch_macos_arm64_1_31_0_archive(fetched_archive):
    """The exact archive the macOS arm64 release fetches: downloads, passes
    its pinned SHA-256, and extracts an arm64 dylib."""
    archive = fetched_archive("osx-arm64", "1.31.0")
    assert archive.name == "onnxruntime-osx-arm64-1.31.0.tgz"
    assert (
        fetch_ort.sha256_of(archive)
        == "1031b36dd3bdaa8d976a6130d9cf2a05e9be320b93ae804f8427b91dc3432afc"
    )
    library, _ = fetch_ort.extract_library(archive, "darwin")
    assert library.name == "libonnxruntime.dylib"
    assert fetch_ort.verify_library_arch(library, "arm64") == "arm64"


@pytest.mark.skipif(not integration_enabled(), reason="set OPEN_PMI_ORT_INTEGRATION=1")
def test_fetch_linux_x64_1_31_0_archive(fetched_archive):
    """The exact archive the Linux x64 release fetches: downloads, passes
    its pinned SHA-256, and extracts an x86_64 shared object."""
    archive = fetched_archive("linux-x64", "1.31.0")
    assert archive.name == "onnxruntime-linux-x64-1.31.0.tgz"
    library, _ = fetch_ort.extract_library(archive, "linux")
    assert library.name == "libonnxruntime.so"
    assert fetch_ort.verify_library_arch(library, "x86_64") == "x86_64"


@pytest.mark.skipif(not integration_enabled(), reason="set OPEN_PMI_ORT_INTEGRATION=1")
def test_macos_intel_archive_is_real_tarball(fetched_archive):
    """Sanity: the pinned Intel archive is a valid, non-empty tarball."""
    archive = fetched_archive("osx-x86_64", "1.23.2")
    with tarfile.open(archive) as bundle:
        members = bundle.getnames()
    assert any(m.endswith("lib/libonnxruntime.dylib") for m in members)


def test_verify_library_arch_rejects_x86_64_for_x86(tmp_path):
    """Regression: substring matching let an x86_64 binary satisfy an
    `x86` expectation ('x86' in 'x86_64'). Architectures must match as
    whole tokens."""
    x64 = arch_file(macho(0x01000007), tmp_path)
    with pytest.raises(SystemExit, match="wrong architecture"):
        fetch_ort.verify_library_arch(x64, "x86")


def test_verify_library_arch_rejects_universal_without_exact_slice(tmp_path):
    universal = arch_file(fat([0x0100000C]), tmp_path)
    with pytest.raises(SystemExit):
        fetch_ort.verify_library_arch(universal, "x86_64")
