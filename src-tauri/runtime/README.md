# ONNX Runtime binaries (platform-aware)

The desktop shell resolves the native ONNX Runtime library at startup:

1. `ORT_DYLIB_PATH` environment variable,
2. `<executable dir>/runtime/<platform library>`,
3. development paths (`runtime/`, `src-tauri/runtime/`),
4. bundled resources.

| Platform | Library | ONNX Runtime version | Source |
| --- | --- | --- | --- |
| Windows x64 | `onnxruntime.dll` (+ `onnxruntime_providers_shared.dll`) | **1.31.0** (committed binary) | **Bundled in this directory** |
| Linux x64 | `libonnxruntime.so` | **1.31.0** | `python tools/fetch_ort.py` |
| macOS ARM64 | `libonnxruntime.dylib` | **1.31.0** | `python tools/fetch_ort.py --target aarch64-apple-darwin` |
| macOS x64 | `libonnxruntime.dylib` | **1.23.2** (1.31.0 publishes no Intel macOS archive) | `python tools/fetch_ort.py --target x86_64-apple-darwin` |

The macOS x64 target is pinned to the last Intel macOS runtime. The
Rust `ort` bindings compile against C API 23, which both runtimes
satisfy, so this split is transparent to the application code. The
fetch script verifies each archive's SHA-256 and the extracted library's
CPU architecture — see [docs/PLATFORMS.md](../../docs/PLATFORMS.md) for
the full per-target matrix.

The Windows DLL shipped here is the upstream binary from the original
project; see LICENSE and ThirdPartyNotices.txt in this directory. Other
platforms fetch the official release — the repository never pretends
the DLL works everywhere, and the app reports inference as unavailable
(with the exact reason) when no library resolves.

Diagnosing: open the Diagnostics workspace — the inference engine
status and the library path are reported there.
