# Open-PMI 3.0 — Performance, Reliability & Release Engineering Overhaul

**Scope**: full audit of the application, runtime and release infrastructure;
diagnosis and root-cause fixes for the reported lag, WebGPU provider errors,
PWA icon 404s, and macOS ARM64 runner failures; main/dev CI/CD parity; and a
genuine Stable/Development desktop update-channel system.

**Baseline**: `main` @ `ba677e0` (Open-PMI 3.0.0 — Solaris Noir).
**Result**: 35 files changed (+985 / −446), 9 commits on `dev`, all verification
suites green (97/97 frontend, 71/71 Rust core, 24 Python, 4/4 manifests,
4/4 inference, training lifecycle, browser QA across 11 routes under two base
paths).

---

## 1. Root causes discovered

| # | Problem | Root cause | Fix |
|---|---------|-----------|-----|
| 1 | Severe lag (not snow-caused — confirmed by measurement) | Four stacked costs: (a) 448 KB of recharts + 174 KB app code + 74 KB ORT JS parsed eagerly on every load, even the marketing site; (b) 18 `backdrop-filter` glass surfaces continuously re-filtering an animated full-screen backdrop (aurora + snow canvases) — measured **~6 ms/frame of compositor work at idle**; (c) every training log line re-rendered the entire workstation; (d) `runInference` **re-fetched the full model artifact on every call** (a full download+parse per slider tick in Model Studio) | Route-level code splitting, runtime scope moved into `/app`, backdrop-filter restricted to transient overlays (`.glass-fx`), 200 ms event coalescing, per-provider artifact cache |
| 2 | `Failed to create WebGPU Context Provider` console errors | WebGPU probed per capability refresh *and* per model load (`requestAdapter()` per call); every bundled tree model re-attempted the doomed JSEP hosting on every reload (JSEP builds ship without `ai.onnx.ml`), re-logging the failure each time; no device-loss handling | One cached adapter probe per provider lifetime; per-model JSEP rejection memory; device-loss mid-inference re-hosts the model on WASM and retries once; all reasons still reported in Diagnostics (never swallowed) |
| 3 | `icons/pwa-192.png 404` + manifest icon errors on GitHub Pages | `public/manifest.webmanifest` used **absolute root paths** (`/icons/pwa-192.png`, `start_url: /app`, `scope: /`) — Vite rebases the `<link rel="manifest">` but not the manifest's contents, so icons resolved against the site root instead of `/Open-PMI/` | All manifest identity fields and icon `src`s are deployment-relative; verified with a new build-time checker (`scripts/verify-pwa.mjs`) wired into CI, plus an emulated Pages deployment test (`scripts/serve-pages.mjs`) |
| 4 | dev branch lacked CI; releases only from main | `ci.yml` triggered on main pushes only; release workflow had no dev channel | dev runs the identical quality gate; a shared reusable release pipeline serves both channels with disjoint tag namespaces |
| 5 | macOS ARM64 release failures (`job was not acquired by Runner of type hosted`) | GitHub-hosted Apple-silicon capacity, **not an application error** — cannot be "fixed" in code | Made the workflow resilient instead: releases stay drafts until a completeness+architecture gate passes, failed jobs can be safely re-run, bounded network retries, documented self-hosted fallback. No claim that queue pressure itself was fixed |
| 6 | Desktop updater had no channel concept; static config, empty endpoints | `tauri.conf.json` updater disabled with no endpoints; the JS plugin API cannot switch endpoints at runtime | New channel-aware Rust command layer that resolves each channel's real GitHub release and drives `UpdaterExt::updater_builder().endpoints(...)` per check |

## 2. Performance — measured before/after

Environment: headless Chromium (software rendering), 1280×577, 300-frame
rAF sampling on the Observatory route. Same method before and after.

| Scenario | Before | After | Δ |
|----------|--------|-------|---|
| Frame time, snow **medium** (default) | avg 24.5 ms · p95 33.4 ms · max 50.1 ms · 8 frames >34 ms | **avg 16.6 ms · p95 16.7 ms · max 16.8 ms · 0 frames >34 ms** | −32% avg, −50% p95, jank eliminated |
| Frame time, snow **high** | avg 25.1 ms · p95 33.4 ms | **avg 16.6 ms · p95 16.7 ms** | −34% avg |
| Frame time, all CSS animations disabled (diagnostic) | avg 16.7 ms | (target reached with animations on) | isolates the compositing cost |
| Initial JS on marketing site | ~830 KB eager (incl. 448 KB charts + 74 KB ORT) | **~295 KB** (index 82 + react 178 + ui 33 + site chunk 7) | −65%; charts/three/ORT load per-route |
| ML runtime initialized on marketing site | yes (ORT JS import, 8 registry network requests at boot) | **no** (zero idle fetches verified) | runtime mounts on `/app` entry only |
| Model artifact per inference call | full fetch + parse **every call** | cached once per provider | eliminates per-slider-tick downloads |
| Training log lines | 1 global re-render each | coalesced at 200 ms (≤5 renders/s) | batched |
| Memory after full route sweep | — | 11 MB heap, stable at idle, no growth | no leaks found |

Snowfall itself measured **1.6–2.2 ms/frame** at medium/high (the user's
suspicion that it was not the bottleneck was correct). It additionally gained
an adaptive budget: sustained >30 ms frames shed 15% of the particle budget
(floor 30%, recovers below 20 ms) with a 60-frame decision window and
hysteresis; when snow is off, the 60 Hz rAF loop parks on a 500 ms preference
poll (~120× fewer wakeups).

### What was NOT degraded
- The Solaris Noir visual identity is intact: gradients, aurora and the glass
  look are unchanged in substance. Static panels keep their translucent tint
  (over the obsidian background the blur was visually a tint); real
  `backdrop-filter` remains on the transient chrome where it is actually
  visible — command palette, toasts, mobile sheet — via the new `.glass-fx`.
- No feature was removed to make numbers better. WebGPU, ONNX, PWA, RTL,
  training, import/export all preserved.

## 3. WebGPU fallback behavior (verified by 9 new tests)

- `requestAdapter()` runs **once per provider lifetime** (was per model load
  and per capabilities refresh).
- A model the JSEP build cannot host is remembered: reloads route straight to
  the full-opset WASM build — no repeated doomed attempts, no repeated console
  errors.
- Device loss **mid-inference** (driver reset) re-hosts that model on WASM,
  retries the batch once, and records the reason for Diagnostics.
- Capability reporting no longer imports the multi-megabyte ORT bundles to
  read a version string (reported from a literal kept in sync by a
  drift-guard test); genuine load failures surface at `loadModel` with the
  real error.
- Diagnostics continues to report `webgpu_rejection` verbatim — the JSEP
  incompatibility is reported, never hidden.

## 4. PWA / GitHub Pages corrections

`manifest.webmanifest`: icons `icons/pwa-192.png` (relative), `start_url:
./#/app`, `scope: ./`, `id: ./`, shortcuts relative; theme/background colors
aligned with Solaris Noir. Verified under an emulated
`http://…/Open-PMI/` deployment: manifest 200 (`application/manifest+json`),
all three icons 200 (`image/png`, correct dimensions), service-worker scope
`/Open-PMI/`, workstation renders, zero console errors. The checker
(`npm run verify:pwa`) fails CI on absolute paths, missing files, wrong PNG
dimensions or an unversioned SW.

## 5. Main/dev CI/CD

- **CI parity**: pushes to `main` *and* `dev` (plus all PRs) run the identical
  gate: TypeScript, 97 Vitest tests, production build, PWA verification, Rust
  core tests+clippy+fmt, Tauri shell clippy (now enforced and clean), the
  Python training pipeline with manifest/inference/lifecycle verification.
- **Releases**: one reusable pipeline (`release-build.yml`) serves both
  channels. Stable (`release.yml`, main + `v*` tags): `vX.Y.Z`/`vX.Y.Z-build.N`,
  `make_latest`. Development (`release-dev.yml`, dev pushes):
  `vX.Y.Z-dev.N`, GitHub prerelease, never latest. Disjoint tag namespaces and
  per-channel concurrency groups prevent cross-channel overwrites.
- **Publication gate** (both channels): a release only leaves draft state when
  every platform installer is present **and** the macOS `.dmg` files are
  mounted and `lipo`-verified to contain the promised architecture (arm64 /
  x86_64). Partial releases stay drafts; re-running the failed job completes
  the set and the gate re-runs.
- PRs targeting either branch run the same validation; a failed required
  check blocks the commit from feeding a release.

## 6. Desktop update channels

Settings → Updates (desktop only; the web build never renders the selector):

- Stable / Development selector with short descriptions, switch confirmation,
  persistence across restarts (`open-pmi-update-channel`).
- `check_channel_update` (Rust) resolves the channel's real release via the
  GitHub API (stable = latest non-prerelease; development = latest `-dev.N`)
  and compares with the installed version using real semver ordering. The UI
  shows installed version, the channel's latest version and update
  availability.
- `install_channel_update` re-resolves the same release and drives the Tauri
  updater against **that release's** signed manifest
  (`latest-stable.json`/`latest-dev.json`) — the endpoint is derived
  server-side from the channel, so the UI preference can never redirect a
  stable install onto development bits. Progress streams to the UI as events;
  errors surface verbatim.
- Signing keys are intentionally not in the repository. Until they exist,
  install reports precisely that ("release X has no signed updater manifest —
  … download the installer from <url>") instead of pretending to update.
  `docs/RELEASE-CHANNELS.md` documents the three-step activation.
- Android/mobile: the commands answer "update channels are only available in
  the desktop build" (compiled-out updater), matching the runtime providers.

## 7. macOS ARM64 release resilience

The observed failure was GitHub-hosted runner capacity — an infrastructure
condition that application code cannot fix, and this report does not claim
otherwise. What changed:

- Native runners preserved (macos-26 arm64, macos-26-intel), explicit
  `--target` + pinned per-target ONNX Runtime; **never** a silent arch
  substitution — now actively prevented by the `lipo` publication gate.
- Bounded (3-attempt) retries only on the transient network download; compile
  failures fail fast.
- Safe recovery: draft-until-complete + per-job re-run + per-channel
  concurrency (no duplicate uploads).
- Documented fallback: a self-hosted Apple-silicon runner with the same labels;
  the workflow requires label+architecture, not a specific host.

## 8. Bug audit highlights (Phase 7)

- Fixed: per-inference model artifact re-fetch (major), duplicate
  capabilities/network probing at boot, per-log-line global re-renders, dead
  `environment_error` field and two clippy regressions in the shell,
  unused `framer-motion` dependency removed, dead `cachedDiagnostics` field.
- Verified clean: 11 routes × (desktop+mobile), zero console errors/overflow;
  real ONNX WASM inference in-browser; training event batching; PCA explorer
  disposal (controls/geometry/material/renderer); settings persistence
  (theme/snow/locale); RTL/fa + LTR/en; mobile bottom nav with rail hidden;
  prediction history store integrity.

## 9. Tests executed (all real, all passing)

| Suite | Result |
|-------|--------|
| `npx tsc --noEmit` | 0 errors |
| `npm run test` (Vitest) | **97/97** (60 prior + 37 new: WebGPU probe caching, JSEP memory, device-loss fallback, capability memoization, ORT version drift guard, channel persistence, desktop channel command mapping/progress/error paths, snow adaptive budget) |
| `npm run build` (+ PWA shell) | 57-file shell, `open-pmi-shell-3.0.0-*` |
| `node scripts/verify-pwa.mjs` (default + `/Open-PMI/` base) | passed (14 checks each) |
| `cargo test --locked` (open-pmi-core) | **71/71** |
| `cargo clippy --all-targets -- -D warnings` (core + shell) | clean |
| `cargo fmt --all --check` (core + shell) | clean |
| `cargo check` (full Tauri shell incl. updater registration) | compiles (verified with the real dependency graph) |
| `python -m pytest python/tests -q` | 24 passed, 4 network-gated skips |
| `python python/tools/validate_manifest.py --all` | 4/4 |
| `python python/tools/verify_manifest_inference.py --all` | 4/4 (accuracies consistent) |
| `python python/tools/verify_training_lifecycle.py` | verified (retrain → promote → inference, tamper rejection, failed-training safety) |
| Workflow YAML + publish-gate shell syntax | 5 workflows parse; gate script passes `bash -n` |
| Browser QA (Chromium) | 11 routes clean (desktop+mobile, no console errors, no overflow); real inference; Pages-base emulation; settings persistence; memory stable |

## 10. Remaining limitations (honest)

- **macOS runner capacity** remains a GitHub infrastructure property; the
  workflow is now safe *around* it (draft gate, safe re-runs, documented
  self-hosted fallback) but queue pressure itself cannot be fixed from here.
- **In-app update installation** requires repository signing keys (documented
  activation path); until then checks are real and errors are precise.
- **Linux desktop `cargo check`** ran against locally extracted GTK/webkit
  development packages; the authoritative shell check is CI's Windows job
  (now clippy-enforced).
- **Android**: configuration validated; no SDK/NDK in this environment to
  rebuild the APK (documented build command unchanged). No device/emulator
  testing was possible.
- **No real-GPU WebGPU run**: headless Chromium has no adapter, so the
  WebGPU-success path is covered by mocked tests; the fallback paths were
  exercised for real.

## 11. Files changed

See the commit list (9 commits on `dev`). Highlights:
`src/App.tsx`, `src/runtime/{browser,context,desktop,engine,types,update-channel}.ts`,
`src/snow/engine.ts`, `src/styles/globals.css`, `src/pages/app/Settings.tsx`,
`src/i18n/locales/{en,fa}.ts`, `src-tauri/src/{updater,lib,engine}.rs`,
`src-tauri/Cargo.{toml,lock}`, `public/manifest.webmanifest`,
`scripts/{verify-pwa,serve-pages}.mjs`, `.github/workflows/{ci,release,release-dev,release-build}.yml`,
`docs/RELEASE-CHANNELS.md`, tests (`runtime, snow, ort-version,
update-channel, desktop-updates`), `package.json` (framer-motion removed,
verify:pwa added).
