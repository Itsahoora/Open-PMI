# Verification log

This file records what was actually checked for Open-PMI.

## Verified (this release-prep pass)

### Frontend

```bash
npm install
npm run build
npm run test
```

- `npm install` completed.
- `npm run build` completed successfully (TypeScript + Vite production build).
- `npm run test` completed successfully (Vitest).

### Rust backend

```bash
cd src-tauri
cargo check
```

- `cargo check` completed successfully for the Tauri/Rust backend.

## Previously verified in this workspace

### Python training

```bash
python -m pip install -r python/requirements.txt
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

### Rust inference tests (local ONNX)

`cargo test` was previously run in this workspace with a local ONNX Runtime library and Windows GNU toolchain configuration. It passed:

```text
running 2 tests
Titanic: probability=0.997187, prediction=1
Diabetes: probability=0.087517, prediction=0
test inference::tests::metadata_feature_order_matches_rust_preprocessing ... ok
test inference::tests::loads_local_onnx_models_and_returns_probabilities ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

The test loaded the local ONNX Runtime library, read local `model.onnx` files and `metadata.json` contracts, and returned real probabilities. No network/cloud inference was used.

## Not verified / known limitations

- **Packaged desktop training path (not end-to-end verified):** development training flow is verified. The code resolves bundled `training/` and `data/` resources and uses an app-data writable models directory, but packaged/installed training was **not** validated on a clean installer/machine. Do not claim packaged training parity until a real packaged smoke test passes.
- Full Tauri packaging and platform-specific installers were not fully verified in this pass.
- Interactive behavior in the native desktop window was not exhaustively exercised.
- macOS/Linux/mobile runtime behavior is not verified; those platforms require a compatible ONNX Runtime library.
