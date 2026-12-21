# Security Policy

## Model artifacts

- Model manifests are validated against the schema-1 contract before
  anything is registered (Rust core, Python tool, TypeScript twin).
- ONNX imports must pin a SHA-256; the hash is recomputed and mismatched
  artifacts are rejected before installation.
- Artifact paths are resolved with traversal protection (`..`, absolute
  paths and hidden components refused).
- Installation is atomic: a staging directory is validated in place and
  renamed; failures leave the previous model intact.
- Imported files are only ever interpreted as ONNX graphs or Polar LR
  JSON weights — never executed as code.

## Updates

- Desktop updates are verified with a minisign public key configured in
  `src-tauri/tauri.conf.json`. The private key is a CI secret
  (`TAURI_SIGNING_PRIVATE_KEY`) and never enters the repository.
- The PWA shell activates only complete, content-hashed builds; the user
  confirms activation.

## Permissions and CSP

- The Tauri capability set is minimal (core, updater, process relaunch,
  URL opening, file dialogs). The CSP allows same-origin resources and
  the GitHub releases endpoint only.
- No telemetry. No remote datasets. Network access happens only for
  user-triggered actions (update checks, requested model downloads).
  Fonts ship with the application (`font-src 'self' data:`); nothing is
  fetched from a remote host at runtime.

## Reporting a vulnerability

Please open a private security advisory on GitHub rather than a public
issue.
