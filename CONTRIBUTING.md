# Contributing to Open-PMI — Polar Observatory

Thank you for improving the observatory. A few ground rules:

## Workflow

1. `npm ci && pip install -r python/requirements.txt`
2. Make your change; keep the typed contracts in sync:
   - manifest: `crates/open-pmi-core/src/manifest.rs` ↔
     `python/training/polar_manifest.py` ↔ `src/runtime/models.ts`
   - evaluation math: `crates/open-pmi-core/src/dataset.rs` ↔
     `src/runtime/models.ts`
3. Verify locally:

```bash
npx tsc --noEmit          # types
npm run test              # vitest (34 tests)
npm run train:all         # both pipelines end-to-end
npm run verify:manifests  # schema-1 contract
npm run verify:inference  # manifest replay vs scikit-learn + ONNX
(cd crates/open-pmi-core && cargo test)   # core contracts
(cd src-tauri && cargo check)             # desktop shell
npm run build             # production build incl. PWA shell
```

## Non-negotiables

- **No fabricated data.** Metrics, progress and capability claims must
  come from real computation. Honest empty states beat decorative
  placeholders.
- **Local-first.** No telemetry, no remote datasets, no hidden network
  calls.
- **Contracts stay honest.** If a task/feature is unsupported, say so
  in the UI instead of approximating.
- **Preserve user data.** Anything touching storage must survive
  application updates.
