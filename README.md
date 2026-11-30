# MiniAI Lab Mini

A local-first desktop lab with exactly two educational machine-learning projects:

1. **Titanic Survival Predictor** — binary classification on the Titanic passenger dataset.
2. **Diabetes Classification Experiment** — an educational classification exercise on the Pima Indians Diabetes dataset. **It is not a medical diagnostic tool.**

The application uses a Tauri 2 Rust backend, React + TypeScript frontend, Python/scikit-learn training scripts, and local ONNX model artifacts with ONNX Runtime inference.

## What is implemented

- Dashboard, project library, two project pages, Training Lab, model registry, and settings.
- Two switchable themes: **Retro Lab** and **Fluent Lab**, driven by CSS variables.
- Reusable UI components and compact responsive layout.
- Real datasets in `data/`, reproducible train/test splits, held-out metrics, and local ONNX export.
- Rust commands for Titanic/Diabetes inference, model metadata, model listing, and Python training execution.
- Preprocessing contract shared between Python training and Rust inference:
  - exact feature order,
  - training-split imputation medians,
  - one-hot rules for Titanic,
  - zero-as-missing rules for Diabetes,
  - StandardScaler mean/scale values.
- Explicit errors when model artifacts are missing. No hardcoded predictions, fake inference, or invented metrics.

## Architecture

```text
src/                         React UI, routing, pages, forms, theme context
src-tauri/src/main.rs        Tauri commands, training process, model discovery
src-tauri/src/inference.rs   ONNX sessions and Rust-side preprocessing
src-tauri/src/models.rs      Serde models shared by commands and inference
src-tauri/models/            Generated ONNX artifacts + metadata.json (+ pipeline.joblib)
src-tauri/runtime/           Local ONNX Runtime native library used at inference time
python/training/             Reproducible scikit-learn training scripts
data/                        Local CSV training datasets
```

`metadata.json` is the contract between training and inference. The Rust engine reads it at startup and uses its scaler/imputer parameters to build the same input tensor the Python model was trained on.

## Setup

Prerequisites:

- Node.js and npm
- Python 3.10+
- Rust toolchain and Tauri 2 system prerequisites for your platform

Install frontend dependencies:

```powershell
npm install
```

Install Python training dependencies:

```powershell
python -m pip install -r python\requirements.txt
```

Train both models:

```powershell
npm run train:all
```

or individually:

```powershell
npm run train:titanic
npm run train:diabetes
```

Run the desktop app in development mode:

```powershell
npm run tauri:dev
```

Build the frontend only:

```powershell
npm run build
```

If `python` is not on `PATH`, set `MINILAB_PYTHON` to a Python executable before starting the app. The Training Lab uses this variable when invoking the scripts.

## Training output

Each script writes:

```text
src-tauri/models/<project>/model.onnx
src-tauri/models/<project>/metadata.json
src-tauri/models/<project>/pipeline.joblib
```

`metadata.json` contains the metrics shown in the UI, the feature order, imputation values, scaler statistics, dataset description, and (for Diabetes) the educational disclaimer. Metrics are computed on a held-out 20% test split with `random_state=42`; they are not hardcoded.

The Training Lab runs the real scripts and reloads the Rust ONNX sessions after a successful run. A failed run shows the process output and does not fabricate results.

## Offline behavior

Prediction is fully local:

- no cloud API calls,
- no telemetry,
- no network request at inference time,
- ONNX Runtime is loaded from the local `src-tauri/runtime/` directory by the Rust `ort` crate,
- input form values stay inside the app.

The included native library is ONNX Runtime 1.31.0 for Windows x64. The backend loads it dynamically at startup, so the Rust build does not download runtime binaries. For another platform, supply a compatible ONNX Runtime library and point `ORT_DYLIB_PATH` at it; those platforms have not been verified here. Once built and with local model artifacts present, inference does not need internet access.

Training is a development-time operation. The scripts read CSV files from `data/` and fail explicitly if they are missing.

## Medical disclaimer

The Diabetes project demonstrates a model on a historical research dataset. Its output is a probability from a machine-learning classifier, not a diagnosis, screening result, or treatment recommendation. Do not use it for clinical decisions. Consult a qualified healthcare professional for medical advice.

## Verification status in this workspace

Verified here:

- `npm install` succeeded.
- `npm run build` (TypeScript + Vite production build) succeeded.
- Python training scripts ran successfully against the local CSVs and generated both ONNX models and metadata files.
- `cargo check`, `cargo build`, and `cargo test` passed for the Rust backend; the inference test loaded local ONNX artifacts and returned real probabilities through the bundled ONNX Runtime.
- App icons and the favicon were generated.

Not verified here:

- Full Tauri desktop packaging or cross-platform bundles.
- Interactive behavior inside the native desktop window.
- Runtime behavior on macOS, Linux, or mobile targets.
- Behavior on machines with different WebView2/ONNX Runtime system prerequisites.

See `docs/VERIFICATION.md` for the exact checks and commands.

## Notes

This is a deliberate two-project lab. There is no plugin marketplace, no unrelated AI project, and no decorative action that claims to train, export, or predict without doing so.
