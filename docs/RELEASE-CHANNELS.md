# Release channels, CI/CD and the desktop updater

Open-PMI ships through two release channels fed by the two long-lived
branches. This document is the contract between the repository's
automation, the desktop update system, and the humans operating both.

## Branch strategy

| Branch  | Role | Feeds | CI (`.github/workflows/ci.yml`) | Release workflow |
| ------- | ---- | ----- | ------------------------------- | ---------------- |
| `main`  | Stable production branch | the stable release channel + the public GitHub Pages site | full quality gate on every push and PR | `release.yml` |
| `dev`   | Development branch | the development (prerelease) channel | **identical** quality gate on every push and PR | `release-dev.yml` |

Both branches run the same validation: TypeScript, the full Vitest
suite, the production web build + PWA asset verification, the Rust core
contracts (tests / clippy / fmt), the Tauri shell clippy, the Python
training pipeline with manifest, inference and training-lifecycle
verification. A PR into either branch that breaks a check cannot feed a
release, because releases are cut from the same validated commits.

Pull requests from `dev` into `main` carry work from one channel into
the other; both sides validate the full matrix before merge.

## Release channels

The pipeline itself lives in one reusable workflow,
[`release-build.yml`](../.github/workflows/release-build.yml); the two
channel orchestrators are thin:

* **Stable** — `release.yml`, triggered by pushes of version tags —
  never by ordinary pushes to `main`. Both stable tag forms are valid:
  `vX.Y.Z` (manual) and `vX.Y.Z-build.N` (CI build suffix). The trigger
  is an ordered pattern list (`v*`, `!*-*`, `v*-build.*` — the last
  matching pattern wins), so development (`vX.Y.Z-dev.N`) and every
  other prerelease tag (`rc`, `beta`, …) is excluded from the stable
  workflow. Published as a normal release, `make_latest=true`.
* **Development** — `release-dev.yml`, triggered by pushes to `dev`.
  Tags: `vX.Y.Z-dev.N`. Published as a GitHub **prerelease**,
  `make_latest=false`.

Both channels build the full artifact set — desktop installers **and**
the Android APK (`Open-PMI-android-stable.apk` /
`Open-PMI-android-dev.apk`, see [ANDROID.md](ANDROID.md#ci-release-builds-automated)).
The channels can never collide: disjoint tag namespaces, and a dev
release is a prerelease that never becomes `/releases/latest`. The
development orchestrator serializes its runs through a `concurrency`
group (`cancel-in-progress: false` — a queued push waits for the
previous release to finish instead of racing it); the stable workflow
declares no concurrency group, and relies on its tag-only trigger: each
run is cut from a distinct version tag. The publication gate (below)
keeps a partially built release permanently in draft until it is
complete.

### Workflow permissions

The pipeline is a *reusable* workflow, and GitHub's rule is absolute: a
reusable workflow's jobs can never be granted more than their caller
declares — "permissions can only be maintained or reduced, not elevated,
throughout the chain". The original pipeline shipped without `permissions`
in the orchestrators, so the call site granted only the repository default
(`contents: read`) while the pipeline's `desktop` and `publish` jobs
request `contents: write` — GitHub rejected the workflow files as invalid
("The nested job 'publish' is requesting 'contents: write', but is only
allowed 'contents: read'"). The contract is now:

* `release.yml` / `release-dev.yml` (the only callers) declare workflow-level
  `permissions: contents: write` and pass `secrets: inherit`; their `tag`
  jobs (string computation only) downgrade themselves to `contents: read`.
* Inside the reusable pipeline, the build/verify jobs (`web`, `verify`,
  `android`) run on `contents: read`; only `desktop` (tauri-action creates
  the draft release and uploads installers) and `publish` need
  `contents: write`.
* Ordinary CI (`ci.yml`) is pinned to `contents: read`; `pages.yml` keeps
  its Pages-specific `pages`/`id-token` grants.
* No personal access token is used anywhere — the built-in `GITHUB_TOKEN`
  suffices. `scripts/verify-workflows.py` enforces this contract offline
  in CI on every push, so a future workflow edit that breaks the
  inheritance chain fails a check before it can break a release.

### Publication gate (all channels)

A release only goes public when the `publish` job confirms:

1. **Completeness** — every platform job attached its installers
   (Windows, Linux, macOS ARM64, macOS Intel) **and** the Android APK was
gated in and attached (7 artifacts). An incomplete set keeps
   the release a draft and fails the gate with a clear error.
2. **Architecture** — the macOS `.dmg` artifacts are mounted and the
   bundled binary is inspected with `lipo -archs`: the ARM64 build must
   contain `arm64`, the Intel build `x86_64`. A wrong-architecture
   artifact can never reach the public release.
3. **APK identity** — `scripts/verify-apk.py gate` re-verifies the APK's
   archive integrity and cross-checks its build-time metadata sidecar:
   SHA-256 (exact bytes), channel, package id and `versionName` against
   the release tag. An APK can never be attached to the other channel's
   release.

This is also the retry story for macOS runner failures: hosted
Apple-silicon capacity is occasionally exhausted (jobs fail with
"The job was not acquired by Runner of type hosted"). Nothing in the
application can fix queue pressure, so the workflow is built to make
recovery cheap and safe instead:

* re-run **only** the failed `desktop (macos-*)` job — the draft release
  keeps its other artifacts, the re-run attaches the missing ones, and
  the publish gate re-runs automatically;
* the same applies to the Android job: it gates the release, never the
  ordinary CI checks in `ci.yml`, and its APK upload to the draft is
  idempotent (a re-run replaces exactly its own asset; desktop assets
  are never touched);
* the release was never public while incomplete, so there is nothing to
  roll back;
* bounded retries (three attempts) exist only for the transient
  *network* step that downloads the pinned ONNX Runtime; deterministic
  compile failures fail fast and are never retried.

If GitHub-hosted Apple-silicon capacity is exhausted for an extended
period, the documented fallback is a **self-hosted Apple Silicon
runner** with the `macos-26` label applied (Actions → Settings →
Runners → New self-hosted runner; assign it the same labels the matrix
expects). The workflow text is runner-agnostic: it requires the label
and native architecture, never a specific host. Do not "work around"
capacity by cross-compiling ARM64 on an Intel runner — the
architecture gate exists precisely to make that kind of silent
substitution impossible.

### Recovering a deleted draft release

The draft release is created by the `desktop` jobs (tauri-action); the
`publish` job only verifies and publishes what already exists on it.
If someone deletes the draft release under a tag:

* re-running **only** the `publish` job cannot recover it — `publish`
  never builds or uploads desktop installers, so the completeness gate
  has nothing to verify and fails again with the same
  *"draft release was not found"* error;
* re-run the **full** release workflow instead: the `desktop` jobs
  re-create the draft release for the tag and upload their installers,
  the `android` job re-attaches its APK, and the publish gate re-runs
  against the complete artifact set.

Deleting an already-published release needs the same full re-run: the
workflow re-creates the draft and publishes it, but the original
release's publish date and any manual notes are lost — prefer re-running
jobs over deleting releases.

## Desktop update channels (in-app)

The desktop app offers a channel selector under **Settings → Updates**
(stable / development; the web build does not render it). The plumbing
is real end-to-end:

1. The preference persists in `open-pmi-update-channel`
   (`src/runtime/update-channel.ts`) and survives restarts.
2. `check_channel_update` (Rust, `src-tauri/src/updater.rs`) resolves
   the channel's actual release from the GitHub API — stable = latest
   non-prerelease, development = latest tag containing `-dev.` — and
   compares it with the installed version with real semver ordering.
3. `install_channel_update` re-resolves the same release and drives the
   Tauri updater **against that release's** signed manifest
   (`latest-stable.json` / `latest-dev.json`) using
   `UpdaterExt::updater_builder().endpoints(...)`. The endpoint is
   derived server-side from the channel's release; the UI preference
   can never redirect a stable install onto development bits or vice
   versa.
4. Download progress streams to the UI as `channel-update-progress`
   events; failures surface the exact Rust error (never a silent
   "no update").

### Enabling signed in-app updates

The repository does not yet commit update signing keys (secrets never
belong in git). Until they exist, `install_channel_update` reports
precisely that — *"release X has no signed updater manifest — the
repository's update signing keys are not configured yet"* — and points
to the release page for a manual download. To activate:

1. Generate a keypair: `npx @tauri-apps/cli signer generate -w
   ~/.tauri/open-pmi.key`.
2. Store the private key + password as repository secrets
   `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`;
   paste the public key into `plugins.updater.pubkey` in
   `src-tauri/tauri.conf.json`.
3. Set `include_updater_json: true` in both channel orchestrators and
   publish the manifests as `latest-stable.json` / `latest-dev.json`
   release assets (the names the Rust resolver already uses).

The channel UI, the Rust endpoint resolution and the version checks
are already live; only the signature material is missing.

## Web / PWA deployment

GitHub Pages deploys from `main` only (`pages.yml`) under the
`/Open-PMI/` base path, with the manifest-relative PWA asset contract
verified in CI (`scripts/verify-pwa.mjs`). The web app updates itself
through its versioned service worker — the desktop channel selector is
deliberately absent there.
