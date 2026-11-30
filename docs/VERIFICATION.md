# Verification log

This file records what was actually checked in the development workspace.

## Verified

### Frontend

```powershell
npm install
npm run build
```

`npm run build` completed successfully with TypeScript and Vite production output.

### Python training

```powershell
python -m pip install -r python\requirements.txt
npm run train:all
```

Both scripts completed successfully and produced:

```text
src-tauri/models/titanic/model.onnx
src-tauri/models/titanic/metadata.json
src-tauri/models/titanic/pipeline.joblib
src-tauri/models/diabetes/model.onnx
src-tauri/models/diabetes/metadata.json
src-tauri/models/diabetes/pipeline.joblib
```

Reported held-out metrics from the generated metadata:

- Titanic: accuracy 0.8045, precision 0.7429, recall 0.7536, F1 0.7482, ROC AUC 0.8465.
- Diabetes: accuracy 0.7468, precision 0.6119, recall 0.7593, F1 0.6777, ROC AUC 0.8219.

These values come from `metadata.json`, not from UI constants.

### ONNX export

The Titanic ONNX graph reports:

```text
inputs:  float_input
outputs: label, probabilities [batch, 2]
```

### Rust backend and local inference

The Rust backend was checked and tested with the GNU Windows toolchain because this workspace has no MSVC `link.exe`:

```powershell
$env:CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER='C:\msys64\mingw64\bin\gcc.exe'
$env:PATH='D:\Projects\MiniLab-AI\src-tauri\runtime;C:\msys64\mingw64\bin;'+$env:PATH
$env:ORT_DYLIB_PATH='D:\Projects\MiniLab-AI\src-tauri\runtime\onnxruntime.dll'
& "C:\Users\Ahoora\.cargo\bin\rustup.exe" run stable-x86_64-pc-windows-gnu cargo check --manifest-path "D:\Projects\MiniLab-AI\src-tauri\Cargo.toml"
& "C:\Users\Ahoora\.cargo\bin\rustup.exe" run stable-x86_64-pc-windows-gnu cargo test --manifest-path "D:\Projects\MiniLab-AI\src-tauri\Cargo.toml" -- --nocapture
```

`cargo check` and `cargo build` completed successfully. `cargo test` completed with:

```text
running 2 tests
Titanic: probability=0.997187, prediction=1
Diabetes: probability=0.087517, prediction=0
test inference::tests::metadata_feature_order_matches_rust_preprocessing ... ok
test inference::tests::loads_local_onnx_models_and_returns_probabilities ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

The test process loaded `src-tauri/runtime/onnxruntime.dll` (ONNX Runtime 1.31.0, Windows x64), read both local `model.onnx` files and their `metadata.json` contracts, and returned real ONNX Runtime probabilities. No network or cloud inference was used.

## Not verified

- Full Tauri packaging and platform-specific installers have not been verified.
- Interactive behavior in the native desktop window has not been fully exercised in this workspace.
- Runtime behavior on macOS, Linux and mobile targets has not been verified; those platforms require their own compatible ONNX Runtime library.
