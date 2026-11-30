# Local ONNX Runtime binaries

This directory contains the Windows x64 ONNX Runtime 1.31.0 native libraries used for offline inference:

- `onnxruntime.dll`
- `onnxruntime_providers_shared.dll`

They were extracted from the official `onnxruntime==1.31.0-cp311-cp311-win_amd64` CPU wheel on PyPI. The matching `LICENSE` and `ThirdPartyNotices.txt` from that wheel are kept alongside them. ONNX Runtime is distributed under the MIT License: https://github.com/microsoft/onnxruntime/blob/main/LICENSE

The Rust backend loads these files at startup through `ort`'s `load-dynamic` feature. No model inference call requires network access.
