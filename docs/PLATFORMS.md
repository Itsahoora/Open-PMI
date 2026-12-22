# Platform Compatibility Matrix

Honest status per platform. "Buildable" means the pipeline can produce
the artifact; it is not a claim of tested-on-hardware installation.

| Platform | Native inference | Training | Web app | Installer | Status |
| --- | --- | --- | --- | --- | --- |
| Windows 10/11 x64 | `onnxruntime.dll` bundled in `src-tauri/runtime/` | Python pipeline | ✔ | `.msi`/`.exe` (NSIS) | **Primary**; upstream project was developed here |
| Linux x64 | `libonnxruntime.so` via `tools/fetch_ort.py` or `ORT_DYLIB_PATH` | Python pipeline | ✔ | `.deb`/`.AppImage` | **Buildable, unverified** on physical hardware in this environment |
| macOS ARM64 (Apple silicon) | `libonnxruntime.dylib` via `tools/fetch_ort.py` | Python pipeline | ✔ | `.dmg` | **Buildable, unverified** |
| macOS x64 | same (pinned to ONNX Runtime **1.23.2** — 1.31.0 publishes no Intel macOS archive) | Python pipeline | ✔ | `.dmg` | C-API pairing verified on Linux x64; app launch still needs a physical Intel Mac |
| Any modern browser (PWA) | ONNX Runtime Web — WASM always; WebGPU only after a real adapter probe | In-browser logistic-regression worker | ✔ | installable | **Verified in this environment** (Chromium headless) |
| Android (aarch64, minSdk 24) | ONNX Runtime Web (WASM) inside the Tauri WebView — the native desktop provider is never used | In-browser worker (native Python is desktop-only, reported honestly) | ✔ | debug APK via `npx tauri android build` | **Buildable**; source structure proven by the delivered 2.0.0 reference APK — see [ANDROID.md](ANDROID.md) for the full status |

## Native runtime versions (desktop)

The release matrix pins the ONNX Runtime version **per target**; the
bindings never guess and never silently substitute another version or
architecture:

| Desktop target | ONNX Runtime | Source |
| --- | --- | --- |
| Windows x64 | **1.31.0** (`onnxruntime.dll` + `onnxruntime_providers_shared.dll`) | Committed in `src-tauri/runtime/` |
| Linux x64 | **1.31.0** (`libonnxruntime.so`) | `python tools/fetch_ort.py` (SHA-256 pinned) |
| macOS ARM64 | **1.31.0** (`libonnxruntime.dylib`) | `python tools/fetch_ort.py --target aarch64-apple-darwin` (SHA-256 pinned) |
| macOS x64 | **1.23.2** (`libonnxruntime.dylib`) | `python tools/fetch_ort.py --target x86_64-apple-darwin` (SHA-256 pinned) |

Why two versions: ONNX Runtime 1.31.0 does not publish an `osx-x86_64`
archive at all — that missing archive is the 404 that broke the macOS
Intel release build — and 1.23.2 is the last release that does. The Rust
`ort` bindings therefore compile against **C API 23** (`api-23` in
`src-tauri/Cargo.toml`), which both runtimes satisfy: 1.23.2 matches it
exactly and 1.31.0 is backward-compatible. Compilation against `api-31`
would reject the 1.23.2 dylib at startup.

`tools/fetch_ort.py` enforces the strategy: pinned SHA-256 verification,
a hard failure on 404s (listing the known-good versions) and a binary
CPU-architecture check of the extracted library, so the archive always
matches the requested target — a cross-build (for example building the
macOS x64 installer from an arm64 Mac) can never package an arm64 dylib
inside the x86_64 app. `python/tests/test_fetch_ort.py` regression-tests
all of this, including real archive downloads in CI.

The release workflow builds each macOS architecture natively: `macos-arm64`
runs on the Apple-silicon runner (`macos-26`) and `macos-x64` runs on the
Intel runner (`macos-26-intel`), so both `.dmg` installers are produced by
their own architecture's toolchain. (`macos-latest` is arm64-only and must
not be used for the x86_64 target.)

## Native runtime resolution (desktop)

`src-tauri/src/engine.rs::resolve_runtime_library` checks, in order:

1. `ORT_DYLIB_PATH`,
2. `<exe dir>/runtime/<platform library>`,
3. `<cwd>/runtime/…` and `<cwd>/src-tauri/runtime/…` (development),
4. bundled resources.

If none exists, **inference is reported unavailable with the exact
message** — the app never pretends a missing library works. Training and
analysis still function because they do not depend on the native
library.

## Web runtime selection

- WASM (`ort-wasm-simd-threaded`) is the baseline; `SharedArrayBuffer`
  is detected and reported in diagnostics (multi-threading requires
  cross-origin isolation headers on your host).
- WebGPU is used only when `navigator.gpu.requestAdapter()` returns a
  real adapter. A missing adapter falls back to WASM — a hanging or
  over-claiming GPU path is considered a bug.

## Data location (desktop)

Writable models, experiments and settings live under the OS application
data directory for `com.minilab.mini` (unchanged identifier from the
pre-Polar releases so existing installations keep their data). Bundled
resources are read-only; baseline models are seeded once into the
writable directory on first launch and never overwritten afterwards.

## CI verification

GitHub Actions runs, on every push/PR:

- `npm ci && npm run build && npm run test` (frontend),
- `cargo test -p open-pmi-core` (pure-Rust contracts; runs everywhere,
  no Tauri system dependencies),
- `cargo check` for the Tauri shell on Windows,
- Python manifest validation + the training smoke test,
- the fetch-ort test suite (offline mapping/checksum/architecture unit
  tests, plus real pinned-archive downloads with SHA-256 and CPU-code
  verification).

See [VERIFICATION.md](VERIFICATION.md) for what was verified in this
environment versus what requires CI or real hardware.
