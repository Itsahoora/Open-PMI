# Platform Compatibility Matrix

Honest status per platform. "Buildable" means the pipeline can produce
the artifact; it is not a claim of tested-on-hardware installation.

| Platform | Native inference | Training | Web app | Installer | Status |
| --- | --- | --- | --- | --- | --- |
| Windows 10/11 x64 | `onnxruntime.dll` bundled in `src-tauri/runtime/` | Python pipeline | ✔ | `.msi`/`.exe` (NSIS) | **Primary**; upstream project was developed here |
| Linux x64 | `libonnxruntime.so` via `tools/fetch_ort.py` or `ORT_DYLIB_PATH` | Python pipeline | ✔ | `.deb`/`.AppImage` | **Buildable, unverified** on physical hardware in this environment |
| macOS ARM64 (Apple silicon) | `libonnxruntime.dylib` via `tools/fetch_ort.py` | Python pipeline | ✔ | `.dmg` | **Buildable, unverified** |
| macOS x64 | same | same | ✔ | `.dmg` | Upstream ONNX Runtime supports it; unverified |
| Any modern browser (PWA) | ONNX Runtime Web — WASM always; WebGPU only after a real adapter probe | In-browser logistic-regression worker | ✔ | installable | **Verified in this environment** (Chromium headless) |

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
- Python manifest validation + the training smoke test.

See [VERIFICATION.md](VERIFICATION.md) for what was verified in this
environment versus what requires CI or real hardware.
