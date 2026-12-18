# Open-PMI

**Open-PMI (Polar Observatory)** is a local-first machine learning desktop/web application for learning, experimentation, and model inspection. It combines a Tauri desktop shell, a React + TypeScript interface, a Rust inference/experiment core, and Python training pipelines for ONNX-based educational ML workflows.

![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Tauri](https://img.shields.io/badge/Tauri-2-orange.svg)
![React](https://img.shields.io/badge/React-18-61dafb.svg)
![Rust](https://img.shields.io/badge/Rust-stable-000000.svg)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-native%20%2B%20web-7c3aed.svg)

> Open-PMI is designed for educational and local research use. It does not provide cloud inference, telemetry, or medical diagnosis.

## Overview

Open-PMI provides a small but real ML workstation with two bundled educational projects:

- **Titanic Survival Predictor** - binary classification on the Titanic passenger dataset.
- **Diabetes Classification Experiment** - educational classification on the Pima Indians Diabetes dataset.

The project focuses on transparent, local ML workflows:

- models are trained by real Python/scikit-learn scripts;
- metrics come from held-out evaluation and saved metadata;
- inference runs locally through ONNX Runtime;
- experiments and model metadata are stored as inspectable artifacts.

## Key Features

- **Local-first desktop app** - Tauri 2 + Rust backend with a React/Vite frontend.
- **Real training pipeline** - Python scripts train models, compute metrics, and export ONNX + manifest/metadata artifacts.
- **Native + web runtime support** - desktop inference uses native ONNX Runtime; the web build includes ONNX Runtime Web assets.
- **Model catalog and studio** - inspect registered models, run predictions, and review model metadata.
- **Training Lab** - run training jobs and view real process output.
- **Experiments and diagnostics** - track runs and inspect runtime/system status.
- **Dataset analysis workspace** - explore bundled datasets and model-oriented analysis views.
- **Bilingual UI** - Persian (RTL, default) and English.
- **PWA/web build support** - the frontend can be built and previewed as a web app; service worker registration is enabled in browser builds.

## Architecture

```text
crates/open-pmi-core/      Core Rust model/experiment/runtime logic
src-tauri/                 Tauri desktop shell, commands, native runtime integration
python/training/           Python training pipelines (Titanic, Diabetes)
python/tools/              Manifest/verification utility scripts
src/                       React UI, routes, runtime providers, visualization
public/                    Static web assets, PWA manifest, bundled web models/data
data/                      Bundled CSV datasets
docs/                      Architecture, manifest, platform, update, and verification docs
scripts/prepare-web.mjs    Prebuild step for web assets (ORT/models/data)
tools/fetch_ort.py         Fetches ONNX Runtime native library for desktop platforms
```

For details, see:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/MODEL_MANIFEST.md](docs/MODEL_MANIFEST.md)
- [docs/PLATFORMS.md](docs/PLATFORMS.md)
- [docs/UPDATES.md](docs/UPDATES.md)
- [docs/VERIFICATION.md](docs/VERIFICATION.md)

## Workspaces

The application includes the following workspaces:

| Workspace | Purpose |
|---|---|
| Observatory | Overview of models, runtime status, and recent activity |
| Model Catalog | Browse and manage registered models |
| Model Studio | Run model inference and inspect model details |
| Training Lab | Start training jobs and review logs/results |
| Experiments | Review recorded experiment runs and lineage |
| Dataset Analysis | Explore dataset distributions and analysis views |
| Diagnostics | Inspect runtime, environment, and system diagnostics |
| Settings | Language, theme, and application settings |

The project also includes website routes (`/`, `/docs`, `/download`, `/privacy`) and the app routes under `/app/*`.

## Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | Tauri 2 |
| Backend | Rust, Tauri plugins, ONNX Runtime (`ort`) |
| Core logic | Rust crate (`crates/open-pmi-core`) |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS |
| Visualization/UI | Recharts, Three.js, Framer Motion, Lucide |
| ML training | Python, scikit-learn, pandas, numpy, skl2onnx, ONNX |
| Model artifacts | ONNX model + manifest/metadata JSON |

## Prerequisites

For local development:

- **Node.js 20.19+** (or 22.12+) and npm
- **Rust** stable toolchain
- **Python 3.10+** for training
- **Tauri system prerequisites** for your platform: <https://tauri.app/start/prerequisites/>

For desktop training, install Python dependencies:

```bash
python -m pip install -r python/requirements.txt
```

If Python is not on `PATH`, set `OPEN_PMI_PYTHON` (or legacy `MINILAB_PYTHON`) to a Python executable before starting the app.

## Quick Start (Desktop)

Install dependencies:

```bash
npm install
python -m pip install -r python/requirements.txt
```

Train the bundled models:

```bash
npm run train:all
```

Fetch the native ONNX Runtime library when needed (especially for Linux/macOS):

```bash
python tools/fetch_ort.py
```

Run the desktop app in development:

```bash
npm run tauri:dev
```

Build a desktop bundle:

```bash
npm run tauri:build
```

## Quick Start (Web / PWA)

Build the web app:

```bash
npm install
npm run build
```

Preview the production build locally:

```bash
npm run preview
```

Notes:

- `npm run build` runs `scripts/prepare-web.mjs` before the Vite build.
- The web build is intended for local preview/static hosting scenarios.
- Native Tauri commands are only available in the desktop shell; browser mode uses the web runtime path where supported.

## Available Scripts

```bash
npm run dev                # Start Vite dev server
npm run build              # Prepare web assets, typecheck, and build
npm run preview            # Preview the production build
npm run test               # Run Vitest tests
npm run tauri:dev          # Run Tauri desktop app in development
npm run tauri:build        # Build desktop bundles
npm run train:titanic      # Train Titanic model
npm run train:diabetes     # Train Diabetes model
npm run train:all          # Train both bundled models
npm run verify:manifests   # Validate model manifests
npm run verify:inference   # Verify manifest-driven inference
npm run icons              # Generate app icons
```

## Model and Data Artifacts

Training scripts write model artifacts under:

```text
src-tauri/models/<project>/
```

Typical outputs include:

- `model.onnx`
- `metadata.json` / manifest metadata
- `pipeline.joblib` (training artifact)

The UI metrics are based on saved evaluation outputs, not hardcoded values.

Bundled datasets are stored in `data/` and documented in [`data/README.md`](data/README.md).

## Privacy and Security

- Inference is local.
- No cloud inference is used by the application.
- No telemetry is intentionally built into the app.
- User inputs and local experiment data stay on the local machine unless the user exports/copies them.

For vulnerability reporting, see [`SECURITY.md`](SECURITY.md).

## Platform Notes

- **Windows x64** is the primary development target in this repository.
- Native ONNX Runtime libraries are platform-specific; see [`docs/PLATFORMS.md`](docs/PLATFORMS.md).
- Tauri updater configuration exists but is intentionally inert until release signing/endpoints are configured (see [`docs/UPDATES.md`](docs/UPDATES.md)).

## Verification and Known Limitations

Verified in this workspace for the current release-prep pass:

- `npm install`
- `npm run build`
- `npm run test`
- `cargo check` (in `src-tauri`)

Known limitations:

- **Packaged desktop training path** is not end-to-end verified on a clean installed build. Development training flows are verified; validate packaged training before claiming installer parity.
- Full Tauri packaging and platform-specific installers were not fully verified in this pass.
- Non-Windows native runtime bundles should be treated as unverified unless tested on target hardware.
- A full native-window smoke test was not exhaustively completed in this pass.

See [`docs/VERIFICATION.md`](docs/VERIFICATION.md) for verification details.

## Contributing

Contributions are welcome. Please read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

## License

This project is licensed under the MIT License. See [`LICENSE`](LICENSE).

Third-party notices:

- ONNX Runtime binaries/notices in `src-tauri/runtime/` are distributed under their upstream licenses.
- Dataset provenance is documented in [`data/README.md`](data/README.md).
