# Update System

Three independent update mechanisms. They never conflate each other:
updating a PWA is not updating the desktop binary; updating a model is
not updating either.

## 1. Desktop application (signed, in place)

Implemented with the official Tauri 2 updater plugin
(`tauri-plugin-updater`).

- The app checks `plugins.updater.endpoints` for a JSON manifest
  describing the newest release.
- Artifacts are verified against `plugins.updater.pubkey` (minisign).
  **The private key never enters the repository** — it is a CI secret
  (`TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`).
- Flow: Settings → *Check for updates* → version + release notes shown →
  **Download and install** with real byte progress → relaunch prompt.
- Data survives updates by construction: models live in the writable
  app-data directory, settings in webview storage, experiments in a
  JSONL file under app data. The bundle identifier
  (`com.minilab.mini`) is unchanged, so installed data continues to
  resolve. The seeded-baseline logic never overwrites existing model
  directories.
- Channels: there is exactly one channel today — every draft release is
  published as the latest stable. If beta channels are ever introduced,
  the release workflow and this document must be updated together.

### Generating signing keys

```bash
npx tauri signer generate -w ~/.tauri/open-pmi.key
```

Commit the printed **public** key into `src-tauri/tauri.conf.json`
(`plugins.updater.pubkey`) and store the private key in repository CI
secrets. The repository ships with `pubkey` empty and `endpoints: []` —
the updater is fully wired but intentionally inert until configured,
which is the honest default for a project without a release
infrastructure yet.

### Release pipeline

`.github/workflows/release.yml` runs for every push to `main`, version
tag (`v*`) or manual dispatch. It builds Windows, Linux and macOS
artifacts, downloads each platform's ONNX Runtime, and publishes the
GitHub Release only after all platform jobs finish. Main-branch builds
use unique tags in the form `v<package-version>-build-<run-number>`.
These releases publish installers without requiring private signing
secrets. Signed in-app updater bundles remain disabled until a public
key, endpoints and repository signing secrets are configured.

The Pages build sets `POLAR_BASE_PATH=/Open-PMI/`. Runtime assets,
datasets and service-worker URLs resolve against that base so the app
works at the repository's GitHub Pages subpath as well as root-hosted
local and desktop builds.

## 2. Web application (PWA shell)

- `vite.config.ts` generates `dist/sw.js` per build with a content-hash
  cache name and the precached application shell (models, datasets and
  WASM binaries are cached on first use to keep the shell light).
- `dist/build-info.json` carries version + content hash + build time.
- On load (and every 30 minutes), the app asks the registration to
  `update()`; a *waiting* worker means a new shell is downloaded.
- The user is notified and must press **Refresh now** — the app never
  reloads silently (`SKIP_WAITING` → `controllerchange` → reload).
- Partial releases can't activate: the whole shell is cached atomically
  under one version-stamped name; the old cache serves until activation.

## 3. Models

Models update independently of both applications:

- Retrain from the Training Lab (the artifact hash changes), or
- Import a newer version through the catalog — installation is atomic
  and hash-verified, so a broken download can never replace a working
  model, or
- Call the import path programmatically with bytes fetched from a model
  index you control. Open-PMI ships no default model index by design
  (local-first, explicit network); configure your own feed and the same
  validation applies.
