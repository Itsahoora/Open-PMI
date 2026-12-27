# <img src="public/icons/pwa-512.png" width="92" align="left" /> Open-PMI — Solaris Noir

### An obsidian-and-gold, local-first machine learning observatory (v3.0.0)

**Solaris Noir** brings datasets, ONNX models, real training, experiments,
3D exploration, diagnostics, a real snowfall physics engine, bilingual controls,
and a mobile Android app — one workspace, everywhere your research runs.

[![MIT License](https://img.shields.io/badge/license-MIT-22c55e.svg?style=for-the-badge)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-ff7a1a.svg?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app/)
[![React](https://img.shields.io/badge/React-18-61dafb.svg?style=for-the-badge&logo=react&logoColor=1f2937)](https://react.dev/)
[![Rust](https://img.shields.io/badge/Rust-stable-de5d24.svg?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![ONNX](https://img.shields.io/badge/ONNX_Runtime-local-7c3aed.svg?style=for-the-badge&logo=onnx&logoColor=white)](https://onnxruntime.ai/)

<img src="public/images/polar-observatory-banner.png" alt="Open-PMI Polar Observatory banner" width="100%">

<div align="center">

**[Download](#-quick-start)** · **[Explore the models](#-bundled-models)** · **[Architecture](#-architecture)** · **[Documentation](#-documentation-map)** · **[Contribute](CONTRIBUTING.md)**

</div>

> [!NOTE]
> Open-PMI is for **education and local research**. Inference stays on the device.
> No cloud inference, no intentional telemetry, and no medical diagnosis.

---

## ✨ Inside the Observatory

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>🧠 Model Studio</h3>
      Inspect manifests, run inference, and understand model outputs.
    </td>
    <td width="33%" valign="top">
      <h3>🏋️ Training Lab</h3>
      Launch real Python training jobs and watch progress unfold.
    </td>
    <td width="33%" valign="top">
      <h3>🧪 Experiments</h3>
      Trace artifacts, metrics, lineage, and recorded evaluation runs.
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <h3>📊 Dataset Analysis</h3>
      Explore histograms, correlations, distributions, and datasets.
    </td>
    <td width="33%" valign="top">
      <h3>🌐 3D PCA Explorer</h3>
      Rotate real point clouds in an interactive Three.js scene.
    </td>
    <td width="33%" valign="top">
      <h3>🧭 Diagnostics</h3>
      Check runtime capabilities, ONNX backends, PWA and system status.
    </td>
  </tr>
</table>

<div align="center">

`Model catalog` · `Live inference` · `ROC / PR curves` · `Confusion matrix`
· `PCA` · `Correlations` · `RTL Persian` · `English` · `PWA` · `Themes`

</div>

---

## 🤖 Bundled Models

| Model | Task | Dataset | Hold-out accuracy | Precision | Recall | F1 | ROC AUC |
|:--|:--|:--:|--:|--:|--:|--:|--:|
| **Titanic Survival Predictor** | Binary classification | 891 rows | **80.45%** | 74.29% | 75.36% | 74.82% | **84.65%** |
| **Diabetes Classification Experiment** | Binary classification | 768 rows | **74.68%** | 61.19% | 75.93% | 67.77% | **82.19%** |
| **Iris Setosa Predictor** | Binary classification | 150 rows | **100.00%** | 100.00% | 100.00% | 100.00% | **100.00%** |
| **Wine Class Predictor** | Binary classification | 178 rows | **94.44%** | 91.67% | 91.67% | 91.67% | **99.65%** |

<table>
  <tr>
    <td width="50%">
      <strong>🚢 Titanic Survival</strong><br>
      <code>RandomForestClassifier</code><br>
      Class, sex, age, family, fare, embarkation<br>
      <sub>Educational classification · 8 manifest features</sub>
    </td>
    <td width="50%">
      <strong>🩺 Diabetes Classification</strong><br>
      <code>RandomForestClassifier</code><br>
      8 clinical measurements from 768 records<br>
      <sub>Educational only · not a diagnostic tool</sub>
    </td>
    <td width="50%">
      <strong>🌼 Iris Setosa Predictor</strong><br>
      <code>RandomForestClassifier</code><br>
      Four flower measurements · Setosa vs. other species<br>
      <sub>Public scikit-learn dataset · model is served with the web app</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>🍇 Wine Class Predictor</strong><br>
      <code>RandomForestClassifier</code><br>
      13 chemical measurements · class 0 vs. other classes<br>
      <sub>UCI Wine recognition dataset · model is served with the web app</sub>
    </td>
  </tr>
</table>

Metrics come from held-out evaluation and saved manifest metadata.
The UI does not hardcode model performance. The Iris and Wine ONNX
artifacts are served from the public web bundle and can be used in the
same local predictor flow as the original models.

---

## 🏗️ Architecture

```mermaid
flowchart LR
  UI[React + TypeScript<br/>Vite + Tailwind] --> RUNTIME{Runtime provider}
  RUNTIME -->|Desktop| TAURI[Tauri 2 shell]
  RUNTIME -->|Browser| WEB[ORT-Web runtime]

  TAURI --> CORE[Open-PMI Core<br/>Rust contracts]
  TAURI --> NATIVE[Native ONNX Runtime]
  TAURI --> PYTHON[Python training jobs]

  WEB --> WASM[WASM / optional WebGPU]
  WEB --> WORKER[Browser training worker]

  CORE --> MANIFEST[Manifest schema 1]
  CORE --> EXPERIMENTS[Experiment lineage]
  CORE --> DATASETS[CSV analysis]
  CORE --> INTEGRITY[SHA-256 artifacts]

  PYTHON --> MODELS[(ONNX + manifests)]
  MODELS --> REGISTRY[Model registry]
  REGISTRY --> UI

  style UI fill:#7c3aed,color:#fff,stroke:#a78bfa
  style TAURI fill:#f97316,color:#fff,stroke:#fb923c
  style WEB fill:#06b6d4,color:#fff,stroke:#22d3ee
  style CORE fill:#2563eb,color:#fff,stroke:#60a5fa
  style MODELS fill:#16a34a,color:#fff,stroke:#4ade80
```

<details>
<summary><strong>📦 Repository map</strong></summary>

```text
crates/open-pmi-core/       Pure-Rust contracts and experiment engine
src-tauri/                  Tauri shell, native runtime, Python job bridge
python/training/            Real Titanic and Diabetes training pipelines
python/tools/               Manifest validation and inference verification
src/                        React UI, runtime providers, charts and 3D
public/                     PWA assets, web models, datasets and banner
data/                       Bundled CSV datasets
docs/                       Architecture, platforms and verification
scripts/prepare-web.mjs     Copies static assets into the web build
tools/fetch_ort.py          Fetches platform-native ONNX Runtime
```

</details>

---

## 🧭 Workspaces

| Workspace | What you can do |
|:--|:--|
| **Observatory** | See models, runtime status and recent activity |
| **Model Catalog** | Browse registered ONNX models and manifests |
| **Model Studio** | Run predictions and inspect model details |
| **Training Lab** | Train models and watch real process output |
| **Experiments** | Review runs and artifact lineage |
| **Dataset Analysis** | Explore distributions, histograms and correlations |
| **Diagnostics** | Inspect browser/native capabilities and runtime health |
| **Settings** | Switch language, theme and application preferences |

The project also includes a public website (`/`, `/docs`, `/download`, `/privacy`)
and the application routes under `/app/*`.

---

## 🧰 Tech Stack

| Layer | Colorful toolkit |
|:--|:--|
| Desktop shell | ![Tauri](https://img.shields.io/badge/Tauri-2-ff7a1a?style=flat-square) |
| Systems | ![Rust](https://img.shields.io/badge/Rust-stable-de5d24?style=flat-square) |
| Interface | ![React](https://img.shields.io/badge/React-18-61dafb?style=flat-square) ![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?style=flat-square) ![Vite](https://img.shields.io/badge/Vite-646cff?style=flat-square) |
| Styling | ![Tailwind](https://img.shields.io/badge/Tailwind_CSS-38bdf8?style=flat-square) |
| Visualization | ![Recharts](https://img.shields.io/badge/Recharts-ef4444?style=flat-square) ![Three.js](https://img.shields.io/badge/Three.js-111827?style=flat-square) |
| Machine learning | ![Python](https://img.shields.io/badge/Python-3776ab?style=flat-square) ![scikit-learn](https://img.shields.io/badge/scikit--learn-f7931e?style=flat-square) |
| Model runtime | ![ONNX](https://img.shields.io/badge/ONNX_Runtime-7c3aed?style=flat-square) |

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 22.12+** (24.x is pinned via `.nvmrc`; Node 20 lacks `Map.groupBy`, which vitest 5 needs)
- **Rust stable**
- **Python 3.12** (3.10.12+ works; the training requirements are pinned to the versions that reproduce the committed artifacts)
- [Tauri platform prerequisites](https://tauri.app/start/prerequisites/)

### Desktop

```bash
npm install
python -m pip install -r python/requirements.txt
npm run train:all
python tools/fetch_ort.py
npm run tauri:dev
```

<details>
<summary><strong>Build desktop bundles</strong></summary>

```bash
npm run tauri:build
```

</details>

### Web / PWA

```bash
npm install
npm run build
npm run preview
```

`npm run build` prepares the web models and datasets, typechecks the
TypeScript, and creates the production PWA. Native Tauri commands are
available only in the desktop shell.

---

## 🎛️ One-Command Scripts

| Command | Job |
|:--|:--|
| `npm run dev` | Vite development server |
| `npm run build` | Prepare assets, typecheck and build |
| `npm run preview` | Preview the production build |
| `npm run test` | Run the Vitest suite |
| `npm run tauri:dev` | Start the desktop app |
| `npm run tauri:build` | Build desktop bundles |
| `npm run train:titanic` | Train the Titanic model |
| `npm run train:diabetes` | Train the Diabetes model |
| `npm run train:extras` | Train the Iris and Wine models |
| `npm run train:all` | Train all four bundled models |
| `npm run verify:manifests` | Validate model manifests |
| `npm run verify:inference` | Verify manifest inference |
| `npm run verify:training` | Verify the retraining lifecycle |
| `npm run icons` | Regenerate PNG icons from `assets/icon.png` |

---

## 🌈 Visuals & Interaction

Open-PMI's experience is built around actual project data:

- **2D charts** — ROC, precision-recall, distributions and confusion matrices
- **3D scenes** — deterministic PCA point clouds with orbit controls
- **Themes** — Polar and Observatory modes, including localized RTL behavior
- **Motion** — Framer Motion transitions and an ambient snowfall treatment
- **PWA** — installable web shell with versioned offline caching
- **Command palette** — move quickly through workspaces with `Ctrl + K`

<p align="center">
  <img src="public/icons/pwa-512.png" alt="Open-PMI app icon" width="180">
</p>

---

## 🔐 Privacy & Safety

| | Local-first behavior |
|:--|:--|
| **Inference** | Runs locally on device or in the browser |
| **Telemetry** | No intentional telemetry |
| **Data** | Models, datasets and experiments stay local unless exported |
| **Medical use** | The Diabetes model is educational only |

For security reports, read [`SECURITY.md`](SECURITY.md).

---

## 🖥️ Platform Status

| Platform | Native runtime | Web | Installer | Status |
|:--|:--|:--:|:--|:--|
| Windows 10/11 x64 | Bundled DLL | ✔ | MSI / NSIS | **Primary** |
| Linux x64 | `fetch_ort.py` | ✔ | DEB / AppImage | Buildable, unverified |
| macOS ARM64 | `fetch_ort.py` (1.31.0) | ✔ | DMG | Buildable, unverified |
| macOS x64 (Intel) | `fetch_ort.py` (1.23.2) | ✔ | DMG | Buildable, unverified |
| Modern PWA browser | ONNX Runtime Web | ✔ | Installable | Browser-verified |

See [`docs/PLATFORMS.md`](docs/PLATFORMS.md) for the honest verification matrix.

---

## 📚 Documentation Map

| Document | Purpose |
|:--|:--|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | System layers and request flows |
| [`docs/MODEL_MANIFEST.md`](docs/MODEL_MANIFEST.md) | ONNX manifest contract |
| [`docs/PLATFORMS.md`](docs/PLATFORMS.md) | Platform compatibility |
| [`docs/DESIGN.md`](docs/DESIGN.md) | Solaris Noir design system |
| [`docs/ANDROID.md`](docs/ANDROID.md) | Android app architecture, build and status |
| [`docs/RELEASE-CHANNELS.md`](docs/RELEASE-CHANNELS.md) | Branch strategy, CI/CD parity, stable/development release and update channels |
| [`docs/ENGINEERING-REPORT-2026-12.md`](docs/ENGINEERING-REPORT-2026-12.md) | Full performance/reliability overhaul report (measurements, root causes) |
| [`docs/VERIFICATION.md`](docs/VERIFICATION.md) | Executed checks and known blockers |
| [`docs/UPDATES.md`](docs/UPDATES.md) | Desktop and PWA update design |
| [`data/README.md`](data/README.md) | Bundled dataset provenance |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Development and contribution guide |

---

## 🤝 Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md),
open an issue or pull request, and keep the project's provenance rules intact:

- [ ] No fake metrics or simulated inference
- [ ] No cloud inference or intentional telemetry
- [ ] No claiming medical validity
- [ ] Preserve dataset and model provenance

---

<div align="center">

**Open-PMI — observe locally, experiment openly.**

[![Open issues](https://img.shields.io/github/issues/Itsahoora/Open-PMI?style=for-the-badge&color=f97316)](https://github.com/Itsahoora/Open-PMI/issues)
[![GitHub stars](https://img.shields.io/github/stars/Itsahoora/Open-PMI?style=for-the-badge&color=facc15)](https://github.com/Itsahoora/Open-PMI/stargazers)
[![License: MIT](https://img.shields.io/badge/License-MIT-22c55e?style=for-the-badge)](LICENSE)

</div>
