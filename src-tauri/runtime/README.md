# ONNX Runtime binaries (platform-aware)

The desktop shell resolves the native ONNX Runtime library at startup:

1. `ORT_DYLIB_PATH` environment variable,
2. `<executable dir>/runtime/<platform library>`,
3. development paths (`runtime/`, `src-tauri/runtime/`),
4. bundled resources.

| Platform | Library | Source |
| --- | --- | --- |
| Windows x64 | `onnxruntime.dll` (+ `onnxruntime_providers_shared.dll`) | **Bundled in this directory** |
| Linux x64 | `libonnxruntime.so` | `python tools/fetch_ort.py` |
| macOS ARM64/x64 | `libonnxruntime.dylib` | `python tools/fetch_ort.py` |

The Windows DLL shipped here is the upstream binary from the original
project; see LICENSE and ThirdPartyNotices.txt in this directory. Other
platforms fetch the official release — the repository never pretends
the DLL works everywhere, and the app reports inference as unavailable
(with the exact reason) when no library resolves.

Diagnosing: open the Diagnostics workspace — the inference engine
status and the library path are reported there.
