# Open-PMI

A local-first desktop ML lab built with **Tauri 2 + Rust + React/TypeScript + Python/scikit-learn + ONNX Runtime**.

It contains exactly two educational projects:

1. **Titanic Survival Predictor** — binary classification on the Titanic passenger dataset.
2. **Diabetes Classification Experiment** — educational classification on the Pima Indians Diabetes dataset. **Not a medical diagnostic tool.**

## Highlights

- **Local-first / offline inference**: predictions run locally through ONNX Runtime; no cloud API calls, no telemetry.
- **Real training pipeline**: Python scripts train scikit-learn models, compute held-out metrics, and export ONNX + `metadata.json`.
- **Rust inference contract**: Rust preprocessing mirrors the training metadata (feature order, imputation, scaling, Titanic one-hot rules, Diabetes zero-as-missing rules).
- **Desktop UI**: dashboard, project pages, Training Lab, Model Catalog, Model Observatory (real metrics/charts), and settings.
- **Bilingual UI**: Persian (`fa`, default, RTL) and English (`en`), with persisted language selection.
- **Two themes**: Retro Lab and Fluent Lab (CSS variable driven).

## Screenshots

> Add screenshots/GIFs here before publishing the repository (Dashboard, a project prediction, Training Lab, Observatory).

## Tech Stack

| Layer | Tech |
|---|---|
| Desktop shell | Tauri 2 |
| Backend | Rust, `ort` (ONNX Runtime), `serde` |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, Recharts |
| ML training | Python, scikit-learn, pandas, numpy, skl2onnx, joblib |
| Model format | ONNX (`model.onnx`) + `metadata.json` contract |

## Project Structure

```text
src/                         React UI (pages, components, i18n, styles)
src-tauri/src/main.rs        Tauri commands, training process, model/resource paths
src-tauri/src/inference.rs   ONNX session loading + preprocessing + inference
src-tauri/src/models.rs      Shared Rust/TS-facing data models
src-tauri/models/            Model artifacts (generated) + metadata
src-tauri/runtime/           Bundled ONNX Runtime native library (Windows x64)
python/training/             Reproducible training/export scripts
data/                        Local CSV datasets
docs/VERIFICATION.md         What was actually verified
```

## Prerequisites

- Node.js 20.19+ (or 22.12+) and npm
- Python 3.10+ (for training)
- Rust stable toolchain
- Tauri 2 system prerequisites for your platform: https://tauri.app/start/prerequisites/

## Quick Start

Install frontend dependencies:

```bash
npm install
```

Install Python training dependencies:

```bash
python -m pip install -r python/requirements.txt
```

Train/export both models (creates ONNX + metadata artifacts):

```bash
npm run train:all
```

Run the desktop app in development:

```bash
npm run tauri:dev
```

## Useful Commands

```bash
npm run dev            # Vite frontend only
npm run build          # TypeScript + production frontend build
npm run test           # Vitest
npm run tauri:dev      # Desktop app (dev)
npm run tauri:build    # Desktop bundle (platform-specific)
npm run train:titanic  # Train Titanic model
npm run train:diabetes # Train Diabetes model
npm run train:all      # Train both
```

If `python` is not on `PATH`, set `OPEN_PMI_PYTHON` (or legacy `MINILAB_PYTHON`) to a Python executable before starting the app.

## Training Output Contract

Each training script writes:

```text
src-tauri/models/<project>/model.onnx
src-tauri/models/<project>/metadata.json
src-tauri/models/<project>/pipeline.joblib
```

`metadata.json` is the source of truth for UI metrics and inference preprocessing. Metrics are computed on a held-out 20% test split (`random_state=42`) and are not hardcoded.

The Training Lab runs the real scripts. A failed run surfaces process output and does not fabricate results.

## Offline / Privacy Notes

- Inference is fully local.
- No cloud API calls and no telemetry.
- Input values stay inside the app.
- ONNX Runtime is loaded from a local runtime library (`src-tauri/runtime/` in this workspace) via `ort` dynamic loading.

The included native ONNX Runtime binary is **Windows x64 (ONNX Runtime 1.31.0)**. Other platforms require a compatible ONNX Runtime library and have not been verified in this workspace.

## Medical Disclaimer

The Diabetes project is an educational demonstration on a historical dataset. Its output is a model probability, **not** a diagnosis, screening result, or treatment recommendation. Do not use it for clinical decisions.

## Verification Status

Verified in this workspace for this release-prep pass (see [`docs/VERIFICATION.md`](docs/VERIFICATION.md)):

- `npm install` completed
- `npm run build` passed (TypeScript + Vite)
- `npm run test` passed (Vitest)
- `cargo check` passed for `src-tauri` (Rust/Tauri backend)

Previously verified in this workspace (documented in `docs/VERIFICATION.md`):

- Python training scripts produced real ONNX/metadata artifacts
- Rust inference tests returned real local ONNX probabilities

Not fully verified / known limitation:

- **Packaged desktop training path**: training is verified in development workflows. The backend resolves bundled `training/` and `data/` resources and writes outputs to a writable app-data models directory, but packaged/installed training has **not been end-to-end verified** on a clean machine/installer. Validate before claiming installer training parity.
- Full Tauri packaging and platform-specific installers were not fully verified in this pass.
- macOS/Linux/mobile runtime bundles are not verified (the bundled ONNX Runtime binary is Windows x64).
- Every interactive flow inside a packaged native window was not exhaustively exercised.

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Security

See [`SECURITY.md`](SECURITY.md).

## License

This project's source code is licensed under the MIT License — see [`LICENSE`](LICENSE).

Third-party notices:

- ONNX Runtime binaries/notice files in `src-tauri/runtime/` are distributed under their upstream licenses (see `src-tauri/runtime/LICENSE` and `src-tauri/runtime/ThirdPartyNotices.txt`).
- Dataset provenance is documented in [`data/README.md`](data/README.md).
