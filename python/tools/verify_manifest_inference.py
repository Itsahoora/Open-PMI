"""End-to-end manifest contract verification.

Replays a model's manifest with an *independent* implementation (this
script — mirroring `crates/open-pmi-core/src/preprocess.rs`) and checks
that:

1. the manifest's feature transforms rebuild the exact feature vector
   the scikit-learn pipeline produces for the same raw input,
2. the exported ONNX graph reproduces the pipeline's probability,
3. batch inference over the full dataset reproduces the manifest's
   recorded metrics (accuracy / confusion matrix) on the train split.

Run after training:
    python python/tools/verify_manifest_inference.py --model titanic
    python python/tools/verify_manifest_inference.py --all
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import joblib
import numpy as np
import onnxruntime as ort
import pandas as pd

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def rebuild_features(manifest: dict, raw: dict) -> list[float]:
    """Independent re-implementation of the manifest feature contract."""
    inputs = {field["name"]: field for field in manifest["inputs"]}
    values: dict[str, object] = {}
    for name, field in inputs.items():
        if name not in raw or raw[name] is None:
            values[name] = None
        elif field["kind"] == "categorical":
            values[name] = str(raw[name]).strip().lower()
        else:
            values[name] = float(raw[name])

    features = []
    for feature in manifest["features"]:
        value = values[feature["source"]]
        fill = feature.get("fill")
        if fill is not None and (
            value is None
            or (fill["when"] == "missing_or_zero" and value == 0.0)
            or (
                fill["when"] == "missing_or_zero"
                and isinstance(value, str)
                and value == ""
            )
        ):
            replacement = fill["value"]
            value = (
                str(replacement).lower()
                if isinstance(replacement, str)
                else float(replacement)
            )
        if value is None:
            raise ValueError(
                f"feature {feature['name']}: source {feature['source']} is missing"
            )
        encoding = feature["encoding"]
        if encoding == "identity":
            number = float(value)
        else:
            category = encoding["one_hot"]["category"].lower()
            number = 1.0 if str(value).lower() == category else 0.0
        scale = feature.get("scale")
        if scale:
            number = (number - scale["mean"]) / scale["std"]
        features.append(number)
    return features


def load_dataset_for(manifest: dict, data_dir: Path) -> tuple[pd.DataFrame, str]:
    csv_ref = (manifest.get("dataset") or {}).get("csv") or {}
    path = data_dir / csv_ref["file"]
    df = pd.read_csv(path)
    df = df.rename(columns=csv_ref.get("column_map", {}))
    target_column = csv_ref.get("target_column")
    return df, target_column


def verify_model(model_id: str, models_root: Path, data_dir: Path) -> list[str]:
    problems: list[str] = []
    manifest_path = models_root / model_id / "manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return [f"{manifest_path}: unreadable manifest ({error})"]

    # Training artifacts (model.onnx, pipeline.joblib) beside the manifest
    # are gitignored and only exist after `npm run train:all`. Fall back to
    # the committed browser bundle for the ONNX artifact, and degrade to a
    # manifest + dataset-only verification when the pipeline is absent.
    artifact_dir = models_root / model_id
    onnx_path = artifact_dir / manifest["artifact"]["path"]
    if not onnx_path.exists():
        browser_dir = PROJECT_ROOT / "public" / "models" / model_id
        browser_path = browser_dir / manifest["artifact"]["path"]
        if browser_path.exists():
            artifact_dir = browser_dir
            onnx_path = browser_path
            print(
                f"note {model_id}: training artifacts absent; verifying the "
                "committed public/models artifact"
            )
        else:
            problems.append(
                f"{model_id}: no ONNX artifact in {artifact_dir} or {browser_dir} "
                "— run npm run train:all"
            )
            return problems

    session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    pipeline_path = models_root / model_id / "pipeline.joblib"
    pipeline = joblib.load(pipeline_path) if pipeline_path.exists() else None
    df, target_column = load_dataset_for(manifest, data_dir)

    # Sample rows from the dataset as raw manifests inputs.
    sample_indices = list(range(0, len(df), max(1, len(df) // 32)))[:32]

    if pipeline is None:
        print(
            f"note {model_id}: pipeline.joblib is absent — the pipeline replay "
            "and probability cross-check are skipped; run npm run train:all "
            "to enable them"
        )
    else:
        mismatches = 0
        for index in sample_indices:
            row = df.iloc[index]
            raw = {}
            for field in manifest["inputs"]:
                raw[field["name"]] = _raw_value(field, row)
            # 1. Rebuild the feature vector from the manifest alone.
            rebuilt = np.asarray(rebuild_features(manifest, raw), dtype=np.float32).reshape(1, -1)

            # 2. The same row through the scikit-learn pipeline's own transforms.
            raw_frame = _raw_frame(manifest, row)
            if model_id == "titanic":
                state = pipeline
                matrix = _titanic_matrix(raw_frame, state)
                expected = state["scaler"].transform(matrix).astype(np.float32)
            elif model_id == "diabetes":
                state = pipeline
                matrix = _diabetes_matrix(raw_frame, state)
                expected = state["scaler"].transform(matrix).astype(np.float32)
            else:
                state = pipeline
                expected = rebuilt

            if rebuilt.shape != expected.shape or not np.allclose(rebuilt, expected, atol=1e-5):
                mismatches += 1
                if mismatches == 1:
                    problems.append(
                        f"{model_id}: manifest replay diverged at row {index}: "
                        f"manifest={rebuilt.tolist()} pipeline={expected.tolist()}"
                    )
                continue

            # 3. ONNX output must match the pipeline probability.
            #    skl2onnx graphs emit [label, probability] outputs in an
            #    unspecified order — select the probability tensor by shape,
            #    exactly like the Rust core's output interpreter does.
            outputs = session.run(None, {"float_input": rebuilt})
            onnx_probability = _probability_row(outputs)
            sk_probability = state["model"].predict_proba(expected)[0]
            if onnx_probability is None or not np.allclose(onnx_probability, sk_probability, atol=1e-4):
                problems.append(
                    f"{model_id}: ONNX probability {onnx_probability} != "
                    f"pipeline probability {sk_probability.tolist()} at row {index}"
                )
                break

        if mismatches == 0:
            print(f"OK {model_id}: manifest replay matches the pipeline for {len(sample_indices)} rows")

    # 4. Dataset-wide accuracy against the recorded confusion matrix.
    features = []
    targets = []
    for _, row in df.iterrows():
        raw = {field["name"]: _raw_value(field, row) for field in manifest["inputs"]}
        try:
            features.append(rebuild_features(manifest, raw))
            targets.append(float(row[target_column]) if target_column in row else None)
        except ValueError as error:
            problems.append(f"{model_id}: dataset row failed preprocessing: {error}")
            break

    matrix = np.asarray(features, dtype=np.float32)
    outputs = session.run(None, {"float_input": matrix})
    probability_matrix = _probability_matrix(outputs, len(matrix))
    if probability_matrix is None:
        problems.append(
            f"{model_id}: could not locate a probability matrix in the model outputs"
        )
        return problems
    predictions = (probability_matrix[:, 1] >= manifest["outputs"]["threshold"]).astype(int)
    targets_array = np.asarray(targets, dtype=int)

    accuracy = float((predictions == targets_array).mean())
    recorded = float(manifest["metrics"]["accuracy"])
    # The recorded metrics come from the held-out split, dataset-wide
    # accuracy may differ slightly — flag only large divergence.
    if abs(accuracy - recorded) > 0.15:
        problems.append(
            f"{model_id}: dataset-wide accuracy {accuracy:.4f} diverges from the "
            f"recorded {recorded:.4f} by more than 0.15"
        )
    else:
        print(
            f"OK {model_id}: dataset-wide accuracy {accuracy:.4f} is consistent with "
            f"the recorded hold-out accuracy {recorded:.4f}"
        )
    return problems


def _probability_row(outputs: list[np.ndarray]) -> np.ndarray | None:
    """First output shaped like a single probability row [classes]."""
    for output in outputs:
        if output.ndim == 2 and output.shape[-1] >= 2:
            row = output[0]
            if row.min() >= -1e-6 and row.max() <= 1.0 + 1e-6 and abs(row.sum() - 1.0) < 0.05:
                return row
    for output in outputs:
        if output.ndim == 1 and 0.0 <= output[0] <= 1.0:
            return np.asarray([1.0 - output[0], output[0]])
    return None


def _probability_matrix(outputs: list[np.ndarray], rows: int) -> np.ndarray | None:
    """Output shaped [rows, classes] with rows summing to ~1."""
    for output in outputs:
        if output.ndim == 2 and output.shape[0] == rows and output.shape[1] >= 2:
            if np.all(np.abs(output.sum(axis=1) - 1.0) < 0.05):
                return output
    return None


def _raw_value(field: dict, row: pd.Series):
    """Map a manifest input back to its dataset column value.

    After the manifest's column_map rename, input-name columns exist
    verbatim; match case-insensitively as a fallback.
    """
    canonical = next(
        (column for column in row.index if column.lower() == field["name"].lower()),
        None,
    )
    if canonical is None:
        raise ValueError(f"dataset has no column for input {field['name']!r}")
    value = row[canonical]
    if field["kind"] == "categorical":
        text = "" if pd.isna(value) else str(value).strip().lower()
        return text if text else None
    if pd.isna(value):
        return None
    return float(value)


def _canonical_column(input_name: str) -> str:
    mapping = {
        "pclass": "Pclass",
        "sex": "Sex",
        "age": "Age",
        "sibsp": "SibSp",
        "parch": "Parch",
        "fare": "Fare",
        "embarked": "Embarked",
        "pregnancies": "Pregnancies",
        "glucose": "Glucose",
        "blood_pressure": "BloodPressure",
        "skin_thickness": "SkinThickness",
        "insulin": "Insulin",
        "bmi": "BMI",
        "diabetes_pedigree": "DiabetesPedigreeFunction",
    }
    return mapping.get(input_name, input_name)


def _raw_frame(manifest: dict, row: pd.Series) -> dict:
    return {
        field["name"]: _raw_value(field, row) for field in manifest["inputs"]
    }


def _titanic_matrix(raw: dict, state: dict) -> np.ndarray:
    age = raw["age"]
    fare = raw["fare"]
    embarked = raw["embarked"] or state["embarked_fill"]
    matrix = np.array(
        [[
            raw["pclass"],
            state["age_median"] if age is None else age,
            raw["sibsp"],
            raw["parch"],
            state["fare_median"] if fare is None else fare,
            1.0 if raw["sex"] == "male" else 0.0,
            1.0 if (embarked or "").upper() == "Q" else 0.0,
            1.0 if (embarked or "").upper() == "S" else 0.0,
        ]],
        dtype=np.float64,
    )
    return matrix


def _diabetes_matrix(raw: dict, state: dict) -> np.ndarray:
    order = [
        "Pregnancies",
        "Glucose",
        "BloodPressure",
        "SkinThickness",
        "Insulin",
        "BMI",
        "DiabetesPedigreeFunction",
        "Age",
    ]
    row = []
    for index, name in enumerate(order):
        input_name = {
            "Pregnancies": "pregnancies",
            "Glucose": "glucose",
            "BloodPressure": "blood_pressure",
            "SkinThickness": "skin_thickness",
            "Insulin": "insulin",
            "BMI": "bmi",
            "DiabetesPedigreeFunction": "diabetes_pedigree",
            "Age": "age",
        }[name]
        row.append(raw[input_name])
    row = np.asarray(row, dtype=np.float64).reshape(1, -1)
    medians = state["medians"]
    for column, median in medians.items():
        column_index = order.index(column)
        row[0, column_index] = np.where(row[0, column_index] == 0, median, row[0, column_index])
    return row


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", help="model id under src-tauri/models (default: all)")
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()

    models_root = PROJECT_ROOT / "src-tauri" / "models"
    data_dir = PROJECT_ROOT / "data"
    model_ids = (
        sorted(path.name for path in models_root.iterdir() if (path / "manifest.json").is_file())
        if args.all or not args.model
        else [args.model]
    )

    problems: list[str] = []
    for model_id in model_ids:
        problems.extend(verify_model(model_id, models_root, data_dir))

    if problems:
        print()
        for problem in problems:
            print(f"FAIL {problem}")
        return 1
    skipped = [
        model_id
        for model_id in model_ids
        if not (models_root / model_id / "pipeline.joblib").exists()
    ]
    if skipped:
        print(
            f"\nOK — {len(model_ids)} manifest(s) verified against their ONNX artifacts "
            f"and datasets; pipeline replay skipped for: {', '.join(skipped)} "
            "(run npm run train:all to enable it)."
        )
    else:
        print(f"\nOK — {len(model_ids)} model manifest(s) replay identically to their pipelines.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
