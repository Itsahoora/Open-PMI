# Architecture — Polar Observatory

Open-PMI is deliberately layered so the browser and the desktop share
typed contracts all the way down. Each subsystem has a single
responsibility and a testable boundary.

```
┌────────────────────────────────────────────────────────────────────┐
│  Workspace Environment (src/)                                     │
│  instrument rail · command palette · workspaces · toasts · i18n   │
├────────────────────────────────────────────────────────────────────┤
│  Runtime Abstraction (src/runtime/)                               │
│  DesktopRuntimeProvider · BrowserRuntimeProvider ·                │
│  EngineRuntimeProvider  → one RuntimeProvider interface           │
├────────────────────────────────────────────────────────────────────┤
│  Model Fabric contract         Execution Kernel contracts         │
│  Manifest (schema 1)           build_features / interpret_outputs │
│  RegistryEntry                 capabilities / evaluation math     │
├──────────────────────────────────────┬─────────────────────────────┤
│  Desktop shell (src-tauri)           │ Browser (src/runtime/browser.ts)
│  engine.rs  — native ORT sessions    │  ORT-Web sessions (WASM/WebGPU)
│  training.rs — Python job manager    │  Logistic-regression worker
│  commands.rs — generic contract      │  IndexedDB model store
│  diagnostics.rs                      │  localStorage experiments
├──────────────────────────────────────┴─────────────────────────────┤
│  Open-PMI Core (crates/open-pmi-core) — pure Rust, no Tauri deps  │
│  manifest · legacy adapter · registry · preprocess · output ·     │
│  artifact (sha256, atomic import) · dataset (CSV, metrics) ·     │
│  experiments (records, lineage, JSONL store)                      │
└────────────────────────────────────────────────────────────────────┘
```

## Subsystems

### Model Fabric
- **Contract**: `crates/open-pmi-core/src/manifest.rs` (Rust),
  `python/training/polar_manifest.py` (trainer), `src/runtime/models.ts`
  (TS twin), validated by `python/tools/validate_manifest.py`.
- **Discovery**: `registry::scan_models_root` enumerates every model
  directory (manifest.json preferred, legacy metadata.json adapted).
  Broken entries are reported, never hidden.
- **Integrity**: every artifact carries a SHA-256; the desktop verifies
  the hash before loading a session, and imports fail closed on
  mismatch. Installation is atomic (staged directory + rename).
- **Legacy adapter**: existing Titanic/Diabetes installations with the
  pre-Polar `metadata.json` are reconstructed into schema-1 manifests at
  load time, so an application update never invalidates trained models.

### Execution Kernel
- **Desktop**: `src-tauri/src/engine.rs` keeps one lazily-created ONNX
  Runtime session per model, LRU-capped, with per-session mutexes so
  different models infer in parallel. The native library is resolved
  per-platform (`onnxruntime.dll` shipped for Windows;
  `tools/fetch_ort.py` for Linux/macOS).
- **Browser**: `src/runtime/browser.ts` uses ONNX Runtime Web. WebGPU is
  only enabled after a real adapter answers `requestAdapter()` — a
  `navigator.gpu` property alone is not evidence. WASM is the always-
  available fallback.
- **The generic inference contract**: `run_inference(model_id, inputs)`
  validates raw inputs against the manifest, builds the feature vector
  (fill → encode → scale), runs the session, and interprets outputs by
  task type. No per-model hardcoding exists anywhere in the stack.

### Experiment Engine
- Desktop: a single-worker queue in `src-tauri/src/training.rs` spawns
  the real Python process, streams stdout lines as Tauri events, parses
  `[polar:progress]` milestones emitted by the scripts, supports
  cancellation by process kill, validates outputs, reloads the registry
  and appends a durable `ExperimentRecord` (JSONL).
- Browser: a Web Worker trains logistic regression with batch gradient
  descent on numeric dataset columns — a genuinely different trainer,
  clearly labeled `polar-lr-json`, never disguised as scikit-learn.
- Every record carries the lineage graph rendered in the Experiments
  workspace.

### Dataset Observatory
Bundled CSVs are parsed and analyzed locally (statistics, correlation,
histograms) and projected with a deterministic PCA (power iteration with
deflation) rendered in an interactive Three.js scene; a 2D fallback
appears when WebGL is unavailable.

### Visualization Engine
2D charts (recharts + custom SVG) and the 3D explorer consume only real
data: manifest metrics, evaluation rows produced by an actual model run,
or dataset statistics. Components render honest empty states when data
is absent — decorative charts are a bug here.

### Update Manager
See [UPDATES.md](UPDATES.md): signed desktop updates through the Tauri
2 updater, versioned PWA shell updates with user-controlled activation,
and hash-verified model replacements independent of both.

## Request flows

**Inference (desktop)**
```
UI → DesktopRuntimeProvider.runInference
   → invoke('run_inference', {model_id, inputs})
   → core::build_features (manifest contract)
   → engine.run_rows (native ORT session)
   → core::interpret_row → InferenceResult → UI
```

**Inference (browser)**
```
UI → BrowserRuntimeProvider.runInference
   → buildFeatures (TS twin of core::build_features)
   → ORT-Web session.run → interpretOutputs (TS twin) → UI
```

**Training (desktop)**
```
UI → training_start(spec) → queue → python train_*.py
   → stdout: [polar:progress] {step, percent}   ← real milestones
   → exit 0 → validate artifacts (core) → registry reload
   → ExperimentRecord appended → training://update event → UI
```

## Engine companion protocol (optional)

`src/runtime/engine.ts` speaks a minimal HTTP contract to an optional
local engine:

| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | GET | probe; `{ "status": "ok" }` |
| `/models` | GET | registry entries |
| `/models/:id/load` / `/unload` | POST | session lifecycle |
| `/models/:id/infer` | POST | `{ inputs }` → `InferenceResult` |
| `/models/:id/evaluate` | POST | `EvaluationRun` |
| `/models/import-preview` / `/import` | POST | staged validation / install |
| `/training/jobs`, `/training/jobs/:id/cancel`, `/training/jobs/clear` | POST/GET | job queue |
| `/experiments` | GET | records |
| `/events` | SSE | training events |
| `/datasets/:name` | GET | CSV text |
| `/diagnostics` | GET | report |

The provider is selected only when an engine URL is configured in
Settings and probes healthy; otherwise the browser runtime runs.
