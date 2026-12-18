# Open-PMI — Polar Observatory

**A local-first personal machine-learning research environment.**
Open-PMI turns a small desktop ML project into a modular research
workstation: a versioned model registry, native and in-browser execution,
a real training pipeline, durable experiment records with lineage, and
scientific 2D/3D visualizations — wrapped in the seasonal *Polar Glass*
design.

![License](https://img.shields.io/badge/license-MIT-blue)
![Tauri](https://img.shields.io/badge/Tauri-2-orange)
![React](https://img.shields.io/badge/React-18-61dafb)
![ONNX Runtime](https://img.shields.io/badge/ONNX%20Runtime-native%20%2B%20web-blueviolet)

---

## What this is

- **A serious instrument, not a dashboard.** An instrument rail, a status
  dock, a global command palette (`Ctrl/Cmd + K`), and information-dense
  workspaces.
- **A real model registry.** Any model with a valid
  [manifest](docs/MODEL_MANIFEST.md) can register — ONNX classifiers and
  regressions, imported artifacts, even models trained inside your
  browser. The original Titanic and Diabetes projects still work; they
  are no longer hardcoded limits.
- **Honest execution.** Native ONNX Runtime on the desktop, ONNX
  Runtime Web (WASM, WebGPU when a real adapter responds) in the
  browser. Capabilities are detected and reported — never assumed, never
  faked.
- **A real experiment engine.** Training jobs stream their actual
  process output; every run is recorded with metrics, seed, environment,
  artifact hash and a lineage graph you can explore.
- **Two products.** A public website with a live application preview,
  and the installable web app (PWA) — plus the signed, auto-updating
  desktop application.

## Quick start (desktop)

```bash
npm install
pip install -r python/requirements.txt

npm run train:all          # trains Titanic + Diabetes, writes ONNX + manifests
python tools/fetch_ort.py  # Windows ships a DLL; Linux/macOS fetch the library

npm run tauri:dev
```

Build an installer:

```bash
npm run tauri:build
```

## Quick start (web / PWA)

```bash
npm run build              # prepares public/ort + public/models automatically
npm run preview            # serve dist/, install the PWA from the browser
```

The web app works offline after first use: the service worker precaches
the application shell and caches models/datasets/runtime binaries on
first access.

## The workspaces

| Workspace | What it does |
| --- | --- |
| **Observatory** | Mission control: live runtime readouts, model ecosystem, recent experiments, system notices |
| **Model Catalog** | Search/filter models by task, state and framework; atomic validated import |
| **Model Studio** | Manifest-driven inference console; live evaluation over the referenced dataset with confusion matrix, ROC, PR and distributions from real outputs |
| **Training Lab** | Real job queue: scikit-learn pipelines on desktop, in-browser logistic regression in a worker; live logs, progress, cancellation |
| **Experiments** | Durable run records with a lineage graph: dataset → preprocessing → training → artifact → evaluation → registration |
| **Dataset Analysis** | Feature histograms, correlation heatmap and an interactive 3D PCA explorer (Three.js, WebGL) with a 2D fallback |
| **Diagnostics** | Only observed values: runtime, sessions, Python, storage, datasets, notices |
| **Settings** | Themes (seasonal Polar Glass + two permanent themes), ambient motion, language, updates |

## Architecture

```
crates/open-pmi-core   Model Fabric + Execution Kernel + Experiment Engine (pure Rust, fully tested)
src-tauri/            Tauri shell: ORT sessions, training process manager, commands, updater
python/training/      scikit-learn pipelines emitting schema-1 manifests + real progress
src/runtime/          Browser/desktop/engine runtime providers, typed contracts
src/                  Polar Glass UI, visualization engine, 3D explorer, website, PWA
public/models, /data  Browser-served baseline models + datasets
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full subsystem
map, [docs/MODEL_MANIFEST.md](docs/MODEL_MANIFEST.md) for the contract,
and [docs/UPDATES.md](docs/UPDATES.md) for the update system.

## Languages

Persian (RTL, default) and English — the entire interface, including
charts and the command palette, is fully bidirectional.

## Privacy

Local-first. No telemetry. Datasets, models, predictions and experiment
records stay in your application data. Network access happens only for
actions you explicitly trigger. See [Privacy](docs/PRIVACY.md) notes on
the website (`/privacy`).

## License

MIT — see [LICENSE](LICENSE). ONNX Runtime is licensed under its own
permissive notice (see `src-tauri/runtime/`).
