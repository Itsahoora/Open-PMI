# The Model Manifest (schema 1)

A model is a **directory** under the models root containing:

- `manifest.json` — the schema-1 contract described here,
- the artifact referenced by the manifest (usually `model.onnx`),
- optional sidecars (`pipeline.joblib`).

`manifest.json` is the single source of truth. The desktop engine, the
browser runtime, the import validator and the training pipeline all read
the same contract. Where an older installation still ships the
pre-Polar `metadata.json`, the loader adapts it on the fly (see
`crates/open-pmi-core/src/legacy.rs`); new training output writes both
files during the migration window.

## Full example

```json
{
  "schema_version": 1,
  "id": "titanic",
  "name": "Titanic Survival Predictor",
  "description": "Predicts passenger survival …",
  "version": "1.2.0",
  "author": "Open-PMI training pipeline",
  "framework": { "name": "scikit-learn", "version": "1.5.2" },
  "format": "onnx",
  "task": "binary_classification",
  "tags": ["classification", "tabular", "education", "titanic"],
  "dataset": {
    "id": "titanic",
    "name": "Titanic - Machine Learning from Disaster",
    "source": "…",
    "samples": 891,
    "target": "Survived",
    "description": "…",
    "csv": {
      "file": "titanic.csv",
      "column_map": { "survived": "survived", "pclass": "pclass", "…": "…" },
      "target_column": "Survived"
    }
  },
  "inputs": [
    { "name": "pclass", "label": "Ticket class", "kind": "integer",
      "required": true, "min": 1, "max": 3, "default": 3 },
    { "name": "sex", "label": "Sex", "kind": "categorical",
      "required": true, "options": ["male", "female"], "default": "male" },
    { "name": "age", "label": "Age", "kind": "float", "required": false,
      "nullable": true, "min": 0, "max": 120, "default": 30.0, "unit": "years" }
  ],
  "features": [
    { "name": "Pclass", "source": "pclass", "encoding": "identity",
      "scale": { "mean": 2.309, "std": 0.833 } },
    { "name": "Age", "source": "age",
      "fill": { "when": "missing", "value": 28.5 },
      "encoding": "identity", "scale": { "mean": 29.556, "std": 13.016 } },
    { "name": "Sex_male", "source": "sex",
      "encoding": { "one_hot": { "category": "male" } },
      "scale": { "mean": 0.645, "std": 0.479 } }
  ],
  "outputs": { "kind": "binary_probability", "positive_index": 1, "threshold": 0.5 },
  "class_labels": { "map": { "0": "Did not survive", "1": "Survived" },
                   "positive": "Survived", "negative": "Did not survive" },
  "metrics": { "accuracy": 0.7989, "…": "…" },
  "training": { "algorithm": "RandomForestClassifier", "random_seed": 42, "…": "…" },
  "artifact": { "path": "model.onnx", "sha256": "…64 hex chars…", "size_bytes": 621k },
  "runtime": { "backend": "onnxruntime", "opset": 12,
               "input": { "name": "float_input", "dtype": "float32", "shape": [-1, 8] } },
  "limitations": "Trained on a single historical manifest …",
  "disclaimer": null,
  "training_date": "2026-12-18T17:41:03Z"
}
```

## Field reference

| Field | Meaning |
| --- | --- |
| `schema_version` | `1`. Loaders reject newer schemas with an upgrade hint and adapt older documents. |
| `id` | Lowercase slug `[a-z0-9-]{1,64}`; registry key and directory name. |
| `version` | semver `major.minor.patch` (pre-release suffix allowed). |
| `format` | `onnx` or `polar-lr-json` (browser-trained weights). |
| `task` | `binary_classification`, `multiclass_classification`, `regression`. Others are rejected honestly — not guessed. |
| `inputs[]` | The raw console schema: `integer` / `float` / `categorical` with ranges, options and defaults. Drives the Model Studio form. |
| `features[]` | Ordered feature construction: optional `fill` (`missing` or `missing_or_zero` + value), then `encoding` (`identity` or `one_hot{category}`, case-insensitive), then optional `scale` (mean/std). This is exactly what inference replays. |
| `outputs` | `binary_probability{positive_index, threshold}`, `class_scores{class_count}` or `regression`. |
| `dataset.csv` | Enables the live evaluation: bundled file, header renames and the ground-truth column. |
| `artifact` | Path relative to the model directory (`..` traversal refused) plus a SHA-256. ONNX imports **require** the hash; mismatched hashes fail closed. |
| `runtime.input.shape` | Tensor shape; the last static dimension must equal `features.length`. |

## Validation

Three independent validators enforce the same invariants:

- Rust: `open_pmi_core::manifest::Manifest::validate` (used by registry,
  imports and tests),
- Python: `python/tools/validate_manifest.py` (CLI + CI),
- TypeScript: `validateManifestContract` (browser imports).

## Importing a model

1. Catalog → **Import model**.
2. Choose `manifest.json` and the artifact (+ optional sidecars).
3. The app runs the contract + integrity validation and previews the
   detected model, features and computed hash.
4. **Install** stages the files, re-validates in place, and swaps them in
   atomically — a failed install leaves the previous model untouched.

Never mark an arbitrary file as a model: imported bytes are only ever
interpreted as an ONNX graph or Polar LR JSON, never executed.

## Training a model that emits manifests

`python/training/polar_manifest.py` assembles and validates the
manifest; the training scripts write the ONNX graph, the manifest, the
legacy metadata document and `pipeline.joblib`, and emit real
`[polar:progress]` milestones for the Training Lab.

After training, mirror the artifacts into the browser bundle with
`npm run prebuild` (or any full `npm run build`).
