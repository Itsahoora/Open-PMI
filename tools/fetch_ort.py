"""Fetch the official ONNX Runtime shared library for the host platform.

Development / packaging helper. The repository ships the Windows x64 DLL
(``src-tauri/runtime/onnxruntime.dll``) because that is the platform the
project was originally developed on. Polar Observatory is platform-aware:
Linux x64 and macOS builds fetch their own library instead of pretending
the DLL works everywhere.

Usage:
    python tools/fetch_ort.py [--version 1.20.1] [--dest src-tauri/runtime]

The script downloads from https://github.com/microsoft/onnxruntime/releases
and verifies that the archive actually contains the expected library for
this platform before placing it in the destination directory.
"""

from __future__ import annotations

import argparse
import shutil
import sys
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path

DEFAULT_VERSION = "1.20.1"

PLATFORMS = {
    ("linux", "x86_64"): "linux-x64",
    ("darwin", "x86_64"): "osx-x86_64",
    ("darwin", "arm64"): "osx-arm64",
    ("windows", "AMD64"): "win-x64",
    ("windows", "x86"): "win-x86",
}

LIBRARY_NAMES = {
    "linux": "libonnxruntime.so",
    "darwin": "libonnxruntime.dylib",
    "windows": "onnxruntime.dll",
}

PROVIDERS_NAMES = {
    "windows": "onnxruntime_providers_shared.dll",
}


def detect_target() -> tuple[str, str]:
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


def download(version: str, target: str) -> Path:
    name = archive_name(version, target)
    url = f"https://github.com/microsoft/onnxruntime/releases/download/v{version}/{name}"
    destination = Path(tempfile.mkdtemp()) / name
    print(f"Downloading {url}")
    with urllib.request.urlopen(url) as response, destination.open("wb") as file:
        shutil.copyfileobj(response, file)
    if destination.stat().st_size < 1_000_000:
        raise SystemExit(f"Downloaded archive looks truncated: {destination}")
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", default=DEFAULT_VERSION)
    parser.add_argument(
        "--dest",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "src-tauri" / "runtime",
    )
    args = parser.parse_args()

    (system, machine) = detect_target()
    print(f"Platform: {system} {machine}")
    archive = download(args.version, PLATFORMS[(system, machine)])
    library, extras = extract_library(archive, system)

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
