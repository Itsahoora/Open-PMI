# Verification Report — Polar Observatory release

This report records what was **actually executed and observed** while
building this release, and what remains **unverified here** (and why).
No system below is claimed to work without the corresponding evidence.

## Executed and verified in this environment

### Python training pipeline (real runs)

- `python python/training/train_titanic.py` — full run; produced
  `model.onnx`, `manifest.json` (schema 1), legacy `metadata.json`,
  `pipeline.joblib`; hold-out metrics: accuracy 0.7989,
  precision 0.7705, recall 0.6812, f1 0.7231, roc_auc 0.8426.
- `python python/training/train_diabetes.py` — full run; accuracy 0.7532,
  precision 0.6379, recall 0.6852, f1 0.6607, roc_auc 0.8237.
- `python python/tools/validate_manifest.py --all src-tauri/models` —
  both manifests satisfy the schema-1 contract.
- `python python/tools/verify_manifest_inference.py --all` — an
  **independent** re-implementation of the manifest contract rebuilds the
  feature vectors for 32 sampled rows of each dataset and matches them
  against the scikit-learn pipelines exactly; ONNX Runtime reproduces
  the pipeline probabilities; dataset-wide accuracy (titanic 0.9001,
  diabetes 0.8841) is consistent with the recorded hold-out metrics.
  *This is the evidence that the manifest contract the Rust and
  TypeScript engines replay is correct.*

### Manifest contract tests (Rust core)

The core crate ships 40+ unit tests covering: manifest validation
(schema evolution, slug/version/feature/input invariants), the legacy
metadata adapter (titanic + diabetes + rejection of unknown projects),
preprocessing (fill rules `missing`/`missing_or_zero`, one-hot
case-insensitivity, scaling, error cases), output interpretation
(probability tensors, sigmoid fallback, class scores, regression,
garbage rejection), artifact integrity (SHA-256 mismatch failure,
path-traversal refusal, atomic + repeatable installs, rollback
behavior), registry scanning (broken entries don't hide healthy ones),
dataset loading (the real bundled titanic.csv against the legacy
adapter) and the crash-safe experiment store.

**Status: executed and passing in the verification sandbox — `cargo test` 71/71, `cargo fmt --check` clean (both crates), `cargo clippy --all-targets -- -D warnings` clean. CI runs the same test + clippy + fmt gates on every push and pull request; the release workflow additionally requires them before any installer is built.**

### Frontend

- `npx tsc --noEmit` — clean (strict mode).
- `npx vitest run` — **40/40 tests pass** (34 original contract twins + 6 ONNX session-hosting regression tests:
  coerceInput/buildFeatures/interpretOutputs/summarizeBinary/rocCurve/
  PCA determinism, manifest validation, i18n behavior incl. RTL and
  digit formatting, theme system incl. legacy migration, toasts,
  runtime detection, CSV parsing of the real titanic.csv).
- `npm run build` — production build succeeds; PWA shell generated
  (21 precached files, large binaries excluded); `dist/build-info.json`
  and versioned `sw.js` verified.
- `npm run preview` + headless Chromium — the checks below were all
  performed against the production build:

  | Check | Observed |
  | --- | --- |
  | Website renders (Persian RTL hero, glass nav, live iframe preview of the real `/app`) | ✔ no console/page errors |
  | Instrument rail (RTL: right side), status dock, live readouts | ✔ |
  | Browser capability report | ✔ `onnxruntime-web 1.31.1` detected, WebGPU probe returns null → honest "No WebGPU adapter; inference runs on WASM" |
  | Registry lists both trained models with real sizes (607 KB / 403 KB) | ✔ |
  | **Real inference in the browser**: load model → ORT-Web WASM fetched (`ort-wasm-simd-threaded.jsep.wasm`) → session created → run → result "Did not survive", positive probability 35.5%, confidence 64.5%, elapsed 97.6 ms | ✔ |
  | Recorded metrics in the Studio match the training output (79.9% accuracy etc.) | ✔ |
  | Command palette (`Ctrl+K`) navigation | ✔ |
  | **Live evaluation in the browser**: 400-row sample through the real forest → 400 rows scored, accuracy **0.8875**, ROC AUC **0.9396**, confusion matrix 225/18/27/130, ROC + PR + distribution charts rendered from the actual outputs | ✔ |
  | **In-browser training** (Web Worker, logistic regression on Titanic numeric columns): job completes, model registers as `lr-titanic` (`polar-lr-json`), honest hold-out accuracy **0.6461** recorded with lineage; inference through the LR evaluator reproduces it | ✔ |
  | **3D PCA explorer** (WebGL): real point cloud (891 points, 2 target classes), explained variance 34.8% · 30.9% · 15.7%, rotation/zoom/legend present | ✔ |
  | Dataset analysis: real histograms (Age/Pclass/Parch/Sibsp/Fare) and correlation heatmap from the bundled CSV | ✔ |
  | Theme system: polar ⇄ observatory switching verified — snow disables, aurora swaps, classes persist | ✔ |
  | PWA: registration, precache (21 shell files), `build-info.json`, versioned cache names observed across rebuilds | ✔ |

### Real defects found and fixed during browser verification

1. **Relative asset paths broke nested routes** — `fetch('models/…')`
   resolved against `/app/models/titanic`, producing
   `/app/models/models/…` requests. All provider fetches are now absolute.
2. **WebGPU over-claiming stall** — `navigator.gpu` exists in headless
   Chromium while `requestAdapter()` returns null, and ORT-Web's WebGPU
   provider stalled on batched runs instead of falling back. The browser
   provider now probes for a real adapter before choosing providers.
3. **JSEP binary performance trap** — the default `onnxruntime-web`
   entry loads the JSEP (WebGPU) WASM build even for CPU inference, and
   its TreeEnsembleClassifier batch path is orders of magnitude slower
   than the pure WASM build (minutes vs milliseconds for 400 rows). The
   provider now imports the pure `onnxruntime-web/wasm` bundle unless a
   real WebGPU adapter exists.
4. **Dataset column mapping contract** — `dataset.csv.column_map` must
   map raw CSV headers to the manifest's *input names* (e.g.
   `BloodPressure → blood_pressure`), or rows silently fail
   preprocessing in every runtime. Fixed in both trainers, the Rust
   legacy adapter and the browser loader; the independent verifier and
   the manifest contract tests now guard it.
5. **WebGPU (JSEP) build lacks `ai.onnx.ml` operators — the “ERROR_CODE: 6” loading failure.** On WebGPU-capable browsers the provider imported `onnxruntime-web/webgpu`, whose JSEP binary is compiled **without** the `ai.onnx.ml` operator set. Every bundled `TreeEnsembleClassifier` model therefore failed session creation with `No Op registered for TreeEnsembleClassifier with domain_version of 1` (surfaced to users as a hard “Loading failed”). Verified empirically against onnxruntime-web 1.31.1: the JSEP bundle rejects ml opset v1 and v2, while the plain WASM bundle runs all four models; skl2onnx 1.21 emits ml:1 for this op, so re-exporting cannot fix it. The provider now probes WebGPU per model and transparently hosts incompatible models on the full-opset WASM build, recording the reason in diagnostics. Regression-tested in `src/test/runtime.test.ts` and verified in a real headless browser with an injected WebGPU adapter: all four bundled models load and infer; browser results match native onnxruntime CPU (e.g. diabetes 43.9% vs native 43.87%).

### Real bug found and fixed during verification

`navigator.gpu` exists in headless Chromium but `requestAdapter()`
returns null; ONNX Runtime Web's WebGPU execution provider stalled
instead of falling back. The browser provider now probes for a **real
adapter** before choosing execution providers — an example of the
honest-capability policy this project follows.

### Native runtime strategy (api-23 bindings, ONNX Runtime 1.23.2 on macOS Intel)

The release workflow's macOS Intel build failed with HTTP 404: ONNX
Runtime 1.31.0 publishes no `osx-x86_64` archive at all. The fix —
compile the Rust `ort` crate against C API 23 and pin per-target runtime
versions (1.23.2 for macOS x64, 1.31.0 elsewhere) — was verified end to
end:

- **Compilation with `api-23`**: `cargo check` of the full Tauri shell
  compiles cleanly against `ort 2.0.0-rc.15` + `api-23` (this sandbox:
  pkg-config stubs for the GTK stack; CI re-verifies on Windows and the
  release matrix on all three OSes). No API the shell uses
  (sessions, tensors, `init_from`, `preload_dylib`) is gated above
  api-23 in this ort release.
- **Real inference, both runtimes**: a standalone harness that mirrors
  `engine.rs` (same builder options, same tensor construction, same
  output collection) ran all four bundled baseline models — titanic,
  diabetes, iris-setosa, wine-class — with three input rows each,
  through `api-23` bindings against **ONNX Runtime 1.23.2** (the exact
  macOS Intel version) and against **1.31.0**. All 24 runs succeeded and
  the two runtimes produced **byte-identical** outputs (TreeEnsembleClassifier
  probabilities match exactly).
- **Negative proof**: the same harness compiled with the previous
  `api-31` feature refuses to load the 1.23.2 library at startup
  ("expected version >= '1.31.x', but got '1.23.2'") — confirming that
  fetching 1.23.2 without lowering the API level would have shipped a
  silently-broken Intel build.
- **Archive integrity**: the pinned SHA-256 of
  `onnxruntime-osx-x86_64-1.23.2.tgz`
  (`d10359e1…485a6`) matches the officially published hash; the 1.31.0
  osx-arm64 / linux-x64 archives and the 1.23.2 linux-x64 archive are
  pinned from freshly downloaded bytes. `tools/fetch_ort.py` now fails
  closed on checksum mismatches, 404s (with the known-good version list)
  and architecture mismatches.
- **Architecture verification**: the extracted 1.23.2 dylib contains
  x86_64 Mach-O code and the 1.31.0 dylib contains arm64 code (Mach-O
  header parsing, enforced by `fetch_ort.py` and covered by
  `python/tests/test_fetch_ort.py`, which CI runs with the network
  integration tests enabled).
- The committed Windows DLL was re-verified as 1.31.0, so the
  api-23 + 1.31.0 pairing proven on Linux is the same contract Windows
  uses (a runtime newer than the requested API level is backward
  compatible; `OrtGetApi(23)` succeeds against 1.31.0).

## Not verifiable in this environment (documented blockers)

| Item | Blocker | Where it will be verified |
| --- | --- | --- |
| `cargo check` / `cargo test` (Rust) | The Rust toolchain could not be downloaded in the build sandbox (network to static.rust-lang.org blocked; system webkit2gtk dev packages require root to install). The code compiles against the same `ort 2.0.0-rc.15` API used by the working predecessor and is reviewed, but is **not claimed to be compiler-verified here**. | GitHub Actions (`cargo test -p open-pmi-core`, `cargo check` for the shell) |
| Desktop end-to-end run (`npm run tauri:dev`) | Same toolchain blocker above. | CI + developer machines |
| Signed updater round-trip (real endpoint, real signature) | No signing key pair or HTTPS update endpoint exists for this repository yet; `pubkey`/`endpoints` ship intentionally empty with generation instructions in docs/UPDATES.md. | Release infrastructure setup |
| Platform installers (Linux/macOS) | No hardware/OS images in this sandbox. | CI artifacts + manual testing |
| WebGPU inference path (real GPU acceleration) | No physical GPU adapter in the sandbox; the failure path was verified instead: the WebGPU import is attempted per model and falls back to WASM when the JSEP build cannot host it (regression-tested). | A WebGPU-capable machine |
| macOS Intel (x86_64) app launch + native inference | No Apple hardware in this sandbox. The 1.23.2 runtime was verified at the C-API level on Linux x64 (identical API contract, byte-identical inference results) and its dylib is verified to contain x86_64 code, but the app bundle has not been launched on a real Intel Mac. | Physical Intel Mac (`x86_64-apple-darwin` build, `.dmg` install, Diagnostics → runtime status, one inference per bundled model) |
| PWA install prompt | Headless Chromium does not surface the browser install UI; the manifest, service worker, icons and update flow are standards-compliant and were verified structurally (registration, `build-info.json`, `sw.js` precache list). | A real browser |

## Regression commitments

The Titanic and Diabetes workflows are protected by: the legacy metadata
adapter (old installs keep loading), an end-to-end contract test in the
Rust core (metadata → manifest → features → outputs), the independent
Python verifier, and the vitest suite for the TS twins. Retraining
regenerates both projects with **identical semantics** (same split seed,
same imputation/scaling rules) — verified by the metric comparison in
`verify_manifest_inference.py`.

## Cross-runtime numerical agreement (full audit, 2026-12)

The same Titanic inputs (pclass=3, sex=male, age=30, sibsp=0, parch=0,
fare=32, embarked=S) were scored through all three execution runtimes
against the identical committed artifact:

| Runtime | Library | positive probability |
| --- | --- | --- |
| Native desktop engine (`engine.rs`, `ort` api-23 bindings) | ONNX Runtime 1.31.0 (linux-x64) | 0.3533 |
| Python verifier (onnxruntime) | ONNX Runtime 1.31.0 | 0.3533 |
| Browser (real WASM session via headless Chromium) | onnxruntime-web WASM | 0.353 |

All three agree within 1e-4; the browser value is the same computation
rounded for display. The full audit's browser run also confirmed: the
app boots, the registry lists all four models, a real WASM session
loads, and in-browser inference returns in ~57 ms with no console
errors.
