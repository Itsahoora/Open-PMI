# Contributing

Thanks for your interest in improving Open-PMI.

## Scope

This project intentionally stays small and local-first:

- exactly two projects: Titanic and Diabetes
- real local training and ONNX inference only
- no fake metrics, no cloud inference, no telemetry

Please keep contributions aligned with that scope.

## Development setup

### Prerequisites

- Node.js 20.19+ (or 22.12+) and npm
- Python 3.10+
- Rust stable toolchain
- Tauri 2 system prerequisites for your OS

### Install

```bash
npm install
python -m pip install -r python/requirements.txt
```

### Run

```bash
npm run tauri:dev
```

### Build / checks

```bash
npm run build
npm run test
cd src-tauri && cargo check
```

### Train models

```bash
npm run train:all
```

Training writes artifacts to `src-tauri/models/<project>/`.

## Pull requests

- Keep changes focused and explain user-visible behavior.
- Preserve offline/local-first behavior.
- Do not add fabricated metrics or placeholder inference.
- If you change training or preprocessing, keep Python and Rust feature contracts in sync (`metadata.json`).
- For UI changes, include screenshots/GIFs and note RTL (Persian) / LTR (English) checks.
- Run the checks you can and report exactly what was/wasn't verified.

## Reporting issues

Please include:

- OS and version
- Node/Python/Rust versions
- steps to reproduce
- expected vs actual behavior
- relevant logs/screenshots (redact personal data)

## Security

Do not open public issues for sensitive security reports. See `SECURITY.md`.
