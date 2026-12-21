"""Fetch the official ONNX Runtime shared library for a platform.

Development / packaging helper. The repository ships the Windows x64 DLL
(``src-tauri/runtime/onnxruntime.dll``, version 1.31.0) because that is the
platform the project was originally developed on. Polar Observatory is
platform-aware: Linux x64 and macOS builds fetch their own library instead
of pretending the DLL works everywhere.

Runtime versions are explicit and target-specific (see ``DEFAULT_VERSIONS``):

* macOS x64 is pinned to **1.23.2** — 1.31.0 does not publish an
  ``onnxruntime-osx-x86_64`` archive at all, which is exactly how the
  macOS Intel release build failed with HTTP 404.
* Windows x64, Linux x64 and macOS ARM64 use **1.31.0**.

The fetched version must be loadable by the Rust ``ort`` crate bindings:
the desktop shell compiles ``ort 2.0.0-rc.15`` against C API **23**
(``api-23`` in ``src-tauri/Cargo.toml``), the highest level the code
actually needs. Every runtime above satisfies ``OrtGetApi(23)`` — 1.23.2
matches it exactly and 1.31.0 is backward-compatible. Never compile against
a higher API level than the oldest runtime you ship (``api-31`` bindings
reject the 1.23.2 dylib with "expected version >= 1.31").

Archives listed in ``ARCHIVE_SHA256`` are verified after download, and the
extracted library's CPU architecture is verified against the requested
target — an arm64 dylib can never be installed for an x86_64 build (or
vice versa), so cross-building on a different host cannot silently fetch
the wrong slice.

Usage:
    python tools/fetch_ort.py [--version <version>] [--dest src-tauri/runtime]
                              [--target x86_64-apple-darwin]

``--version`` defaults to the pinned version for the selected target and
only needs overriding for experiments.

``--target`` takes a Rust/Tauri target triple and overrides host
autodetection — required when cross-building (for example building the
macOS x64 installer from an arm64 Mac, where host detection would fetch
an arm64 dylib that can never load in the x86_64 app). The release
workflow passes it explicitly on every fetch, including on the
architecture-matched runners (macos-26 / macos-26-intel), so the archive
follows the app's target rather than whatever the host happens to be.

The script downloads from https://github.com/microsoft/onnxruntime/releases
and verifies that the archive actually contains the expected library for
this platform before placing it in the destination directory.
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import struct
import sys
import tarfile
import tempfile
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

# Native runtime version per archive target. The desktop shell compiles
# the Rust `ort` crate against C API 23, which every runtime here satisfies
# (1.23.2 matches it exactly; 1.31.0 is backward-compatible). macOS x64
# stays on 1.23.2 because 1.31.0 publishes no Intel macOS archive — a
# missing archive is a hard HTTP 404. Windows x86 has no entry on purpose:
# ONNX Runtime stopped publishing 32-bit Windows archives long ago.
DEFAULT_VERSIONS = {
    "osx-x86_64": "1.23.2",
    "osx-arm64": "1.31.0",
    "linux-x64": "1.31.0",
    "win-x64": "1.31.0",
}

# SHA-256 of the official GitHub release archives, so a truncated, corrupted
# or tampered download can never be packaged. New entries must be computed
# from the exact archive (e.g. `sha256sum onnxruntime-<target>-<version>.tgz`)
# or copied from the release's published checksums.
ARCHIVE_SHA256 = {
    ("osx-x86_64", "1.23.2"): "d10359e16347b57d9959f7e80a225a5b4a66ed7d7e007274a15cae86836485a6",
    ("osx-arm64", "1.31.0"): "1031b36dd3bdaa8d976a6130d9cf2a05e9be320b93ae804f8427b91dc3432afc",
    ("linux-x64", "1.23.2"): "1fa4dcaef22f6f7d5cd81b28c2800414350c10116f5fdd46a2160082551c5f9b",
    ("linux-x64", "1.31.0"): "cc5c72baf5ae5c8238a6841f0897227be2d02826b9cf98eaf02fdefaeeb03a57",
    ("win-x64", "1.31.0"): "3958d8a44984160692c1b4ffd0de3cb48f8c39f9d34bb31e433db06e30b82195",
}

PLATFORMS = {
    ("linux", "x86_64"): "linux-x64",
    ("darwin", "x86_64"): "osx-x86_64",
    ("darwin", "arm64"): "osx-arm64",
    ("windows", "AMD64"): "win-x64",
    ("windows", "x86"): "win-x86",
}

# Rust/Tauri target triple -> (system, machine) used by PLATFORMS.
TARGET_TRIPLES = {
    "x86_64-unknown-linux-gnu": ("linux", "x86_64"),
    "x86_64-pc-windows-msvc": ("windows", "AMD64"),
    "x86_64-pc-windows-gnu": ("windows", "AMD64"),
    "aarch64-apple-darwin": ("darwin", "arm64"),
    "x86_64-apple-darwin": ("darwin", "x86_64"),
}

LIBRARY_NAMES = {
    "linux": "libonnxruntime.so",
    "darwin": "libonnxruntime.dylib",
    "windows": "onnxruntime.dll",
}

PROVIDERS_NAMES = {
    "windows": "onnxruntime_providers_shared.dll",
}

# Mach-O cputype -> architecture (subset that ONNX Runtime publishes).
MACHO_CPUS = {0x01000007: "x86_64", 0x0100000C: "arm64", 0x00000007: "x86", 0x0000000C: "arm"}
# ELF e_machine -> architecture.
ELF_MACHINES = {62: "x86_64", 183: "arm64", 3: "x86"}
# PE machine -> architecture.
PE_MACHINES = {0x8664: "x86_64", 0xAA64: "arm64", 0x014C: "x86"}
# Normalized machine from PLATFORMS -> architecture the library must contain.
EXPECTED_ARCHES = {"x86_64": "x86_64", "AMD64": "x86_64", "arm64": "arm64", "x86": "x86"}


def detect_target(triple: str | None = None) -> tuple[str, str]:
    if triple:
        normalized = triple.lower().strip()
        if normalized not in TARGET_TRIPLES:
            raise SystemExit(
                f"Unknown target triple '{triple}'. Supported: {sorted(TARGET_TRIPLES)}"
            )
        return TARGET_TRIPLES[normalized]

    import platform

    system = platform.system().lower()
    machine = platform.machine().lower()
    if machine == "amd64":
        machine = "x86_64"
    if machine in ("x86-64", "x64"):
        machine = "x86_64"
    key = (system, machine)
    if key not in PLATFORMS:
        raise SystemExit(
            f"Unsupported platform for the ONNX Runtime download: {system}-{machine}.\n"
            "See docs/PLATFORMS.md for the compatibility matrix."
        )
    return key


def archive_name(version: str, target: str) -> str:
    if target.startswith("win"):
        return f"onnxruntime-{target}-{version}.zip"
    return f"onnxruntime-{target}-{version}.tgz"


def archive_url(version: str, target: str) -> str:
    return (
        "https://github.com/microsoft/onnxruntime/releases/download/"
        f"v{version}/{archive_name(version, target)}"
    )


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_archive(path: Path, target: str, version: str) -> None:
    """Verify a downloaded archive against the pinned SHA-256, if any.

    Unpinned (target, version) combinations only produce a notice; a
    pinned combination with a mismatching hash is a hard failure.
    """
    expected = ARCHIVE_SHA256.get((target, version))
    if expected is None:
        print(f"Note: no SHA-256 pin for {path.name}; proceeding without checksum verification.")
        return
    actual = sha256_of(path)
    if actual != expected:
        raise SystemExit(
            f"SHA-256 mismatch for {path.name}:\n  expected {expected}\n  found    {actual}\n"
            "The archive is corrupt or was replaced — do not use it."
        )
    print(f"SHA-256 verified: {actual}")


def download(version: str, target: str) -> Path:
    """Download the archive for `target` at `version` and verify its checksum."""
    url = archive_url(version, target)
    name = archive_name(version, target)
    destination = Path(tempfile.mkdtemp()) / name
    print(f"Downloading {url}")
    try:
        with urllib.request.urlopen(url, timeout=60) as response, destination.open("wb") as file:
            shutil.copyfileobj(response, file)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            raise SystemExit(
                f"ONNX Runtime {version} does not publish an archive for {target} "
                f"({url} returned 404).\n"
                f"Known-good versions for this target: "
                f"{[v for (t, v) in ARCHIVE_SHA256 if t == target] or 'none pinned yet'}.\n"
                "Check https://github.com/microsoft/onnxruntime/releases — never "
                "substitute another architecture's archive."
            ) from error
        raise
    if destination.stat().st_size < 1_000_000:
        raise SystemExit(f"Downloaded archive looks truncated: {destination}")
    verify_archive(destination, target, version)
    return destination


def extract_library(archive: Path, system: str) -> tuple[Path, list[Path]]:
    library_name = LIBRARY_NAMES[system]
    staging = archive.parent / "extracted"
    if archive.name.endswith(".zip"):
        with zipfile.ZipFile(archive) as bundle:
            bundle.extractall(staging)
    else:
        with tarfile.open(archive) as bundle:
            bundle.extractall(staging, filter="data")

    found: list[Path] = list(staging.rglob(library_name))
    if not found:
        raise SystemExit(f"{library_name} was not inside the downloaded archive")
    extras: list[Path] = []
    providers_name = PROVIDERS_NAMES.get(system)
    if providers_name:
        extras = [path for path in staging.rglob(providers_name) if path.is_file()]
    return found[0], extras


def library_arch(path: Path) -> str:
    """Identify the CPU architecture inside a Mach-O / ELF / PE library.

    Returns one of "x86_64", "arm64", "x86", "universal[arch,arch]" or
    "unknown" — never guesses, so callers can hard-fail on surprises.
    """
    with path.open("rb") as file:
        header = file.read(4096)
    if len(header) < 20:
        return "unknown"

    macho = struct.unpack_from("<I", header, 0)[0]
    if macho in (0xFEEDFACF, 0xFEEDFACE):
        # Mach-O: cputype is a little-endian u32 right after the magic.
        cpu = struct.unpack_from("<I", header, 4)[0]
        return MACHO_CPUS.get(cpu, f"macho-cpu:{cpu:#x}")
    if header[:4] == b"\xca\xfe\xba\xbe":
        # Standard big-endian fat/universal Mach-O: nfat_arch then one
        # 20-byte fat_arch record per slice (cputype first).
        count = struct.unpack_from(">I", header, 4)[0]
        slices = []
        for index in range(min(count, 8)):
            cpu = struct.unpack_from(">I", header, 8 + index * 20)[0]
            slices.append(MACHO_CPUS.get(cpu, f"cpu:{cpu:#x}"))
        return f"universal[{','.join(slices)}]"
    if header[:4] == b"\xbe\xba\xfe\xca":
        # Byte-swapped (little-endian) fat Mach-O: same layout, LE.
        count = struct.unpack_from("<I", header, 4)[0]
        slices = []
        for index in range(min(count, 8)):
            cpu = struct.unpack_from("<I", header, 8 + index * 20)[0]
            slices.append(MACHO_CPUS.get(cpu, f"cpu:{cpu:#x}"))
        return f"universal[{','.join(slices)}]"
    if header[:4] == b"\x7fELF":
        machine = struct.unpack_from("<H", header, 18)[0]
        return ELF_MACHINES.get(machine, f"elf-machine:{machine}")
    if header[:2] == b"MZ":
        offset = struct.unpack_from("<I", header, 0x3C)[0]
        if header[offset : offset + 4] == b"PE\x00\x00":
            machine = struct.unpack_from("<H", header, offset + 4)[0]
            return PE_MACHINES.get(machine, f"pe-machine:{machine:#x}")
    return "unknown"


def verify_library_arch(path: Path, machine: str) -> str:
    """Fail unless the library actually contains code for `machine`.

    This is the guard against packaging an arm64 dylib inside an x86_64
    app (or vice versa) when cross-building on a host of the other
    architecture. Architectures are compared as whole tokens — substring
    matching would let an `x86_64` binary satisfy an `x86` expectation.
    """
    expected = EXPECTED_ARCHES.get(machine, machine)
    found = library_arch(path)
    # Normalize both sides to a set of architecture tokens: plain arches
    # are a single token, `universal[a,b]` splits into its slices.
    found_tokens = {
        token.strip()
        for token in found.replace("universal[", " ").replace("]", " ").replace(",", " ").split()
    }
    if expected not in found_tokens:
        raise SystemExit(
            f"{path.name} contains {found!r} code, but the target needs {expected!r}.\n"
            "Refusing to install a library for the wrong architecture — pass the "
            "correct --target when cross-building."
        )
    print(f"Architecture verified: {path.name} contains {expected} code ({found})")
    return found


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--version",
        help="ONNX Runtime version. Defaults to the pinned version for the target.",
    )
    parser.add_argument(
        "--target",
        help=(
            "Rust/Tauri target triple (e.g. x86_64-apple-darwin). Defaults to the"
            " host platform; pass it explicitly when cross-building."
        ),
    )
    parser.add_argument(
        "--dest",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "src-tauri" / "runtime",
    )
    args = parser.parse_args()

    (system, machine) = detect_target(args.target)
    archive_target = PLATFORMS[(system, machine)]
    version = args.version
    if version is None:
        version = DEFAULT_VERSIONS.get(archive_target)
        if version is None:
            raise SystemExit(
                f"No default ONNX Runtime version for {archive_target} — ONNX Runtime "
                "no longer publishes archives for it. Pass --version explicitly for a "
                "legacy release if you are sure one exists."
            )
    print(f"Platform: {system} {machine} ({archive_target}), ONNX Runtime {version}")

    archive = download(version, archive_target)
    library, extras = extract_library(archive, system)
    verify_library_arch(library, machine)
    for extra in extras:
        verify_library_arch(extra, machine)

    args.dest.mkdir(parents=True, exist_ok=True)
    shutil.copy2(library, args.dest / library.name)
    for extra in extras:
        shutil.copy2(extra, args.dest / extra.name)
    print(f"Installed {library.name} into {args.dest}")
    for extra in extras:
        print(f"Installed {extra.name} into {args.dest}")
    print(
        "\nThe native runtime resolves this automatically through its platform-aware "
        "lookup (ORT_DYLIB_PATH, bundled resources, src-tauri/runtime)."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
