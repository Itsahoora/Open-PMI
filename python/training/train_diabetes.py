"""Train the diabetes classification experiment and export a local ONNX artifact.

Educational use only: the output is not a diagnosis or treatment recommendation.
Preprocessing is mirrored exactly in src-tauri/src/inference.rs and described by
metadata.json next to the exported model.

In development the script uses the repository's data/ and src-tauri/models/
directories. The desktop app passes --data-dir and --output-dir so training also
works from a read-only installed bundle with writable application data.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType

RANDOM_STATE = 42
TEST_SIZE = 0.2
N_ESTIMATORS = 120
MAX_DEPTH = 7

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = PROJECT_ROOT / "data" / "diabetes.csv"
MODELS_DIR = PROJECT_ROOT / "src-tauri" / "models" / "diabetes"
MODEL_PATH = MODELS_DIR / "model.onnx"
METADATA_PATH = MODELS_DIR / "metadata.json"
PIPELINE_PATH = MODELS_DIR / "pipeline.joblib"

FEATURE_NAMES = [
    "Pregnancies",
    "Glucose",
    "BloodPressure",
    "SkinThickness",
    "Insulin",
    "BMI",
    "DiabetesPedigreeFunction",
    "Age",
]
ZERO_AS_MISSING = ["Glucose", "BloodPressure", "SkinThickness", "Insulin", "BMI"]


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the local Diabetes ONNX model.")
    parser.add_argument(
        "--data-dir",
        type=Path,
        help="Directory containing diabetes.csv (defaults to the repository data directory).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="Root output directory; artifacts are written to <output-dir>/diabetes.",
    )
    return parser.parse_args(argv)


def configure_paths(args: argparse.Namespace) -> None:
    global DATA_PATH, MODELS_DIR, MODEL_PATH, METADATA_PATH, PIPELINE_PATH

    data_root = args.data_dir.resolve() if args.data_dir else PROJECT_ROOT / "data"
    output_root = (
        args.output_dir.resolve()
        if args.output_dir
        else PROJECT_ROOT / "src-tauri" / "models"
    )
    DATA_PATH = data_root / "diabetes.csv"
    MODELS_DIR = output_root / "diabetes"
    MODEL_PATH = MODELS_DIR / "model.onnx"
    METADATA_PATH = MODELS_DIR / "metadata.json"
    PIPELINE_PATH = MODELS_DIR / "pipeline.joblib"


def load_dataset() -> pd.DataFrame:
    if not DATA_PATH.exists():
        raise SystemExit(
            f"Missing dataset: {DATA_PATH}\n"
            "Download the documented Pima Indians Diabetes CSV into the data directory before training."
        )

    df = pd.read_csv(DATA_PATH)
    required = FEATURE_NAMES + ["Outcome"]
    missing = [column for column in required if column not in df.columns]
    if missing:
        raise SystemExit(f"Dataset is missing required columns: {missing}")

    df = df[required].dropna(subset=["Outcome"]).copy()
    df["Outcome"] = df["Outcome"].astype(int)
    return df


def fit_preprocessing(x_train: pd.DataFrame) -> dict:
    """Fit imputation medians and scaling on the training split only."""
    prepared = prepare_missing_values(x_train)
    medians = {column: float(prepared[column].median()) for column in ZERO_AS_MISSING}
    raw_matrix = transform_raw(prepared, medians)
    scaler = StandardScaler().fit(raw_matrix)
    return {"medians": medians, "scaler": scaler}


def prepare_missing_values(frame: pd.DataFrame) -> pd.DataFrame:
    prepared = frame.copy()
    for column in ZERO_AS_MISSING:
        prepared[column] = prepared[column].replace(0, np.nan)
    return prepared


def transform_raw(prepared: pd.DataFrame, medians: dict[str, float]) -> np.ndarray:
    """Convert clinical fields into the exact ONNX input feature order."""
    columns = []
    for column in FEATURE_NAMES:
        if column in medians:
            values = prepared[column].fillna(medians[column])
        else:
            values = prepared[column]
        columns.append(values.to_numpy(dtype=np.float32))

    matrix = np.column_stack(columns).astype(np.float32)
    if matrix.shape[1] != len(FEATURE_NAMES):
        raise RuntimeError("Diabetes feature count mismatch")
    return matrix


def evaluate(model, x_test: np.ndarray, y_test: pd.Series) -> dict:
    predictions = model.predict(x_test)
    positive_probabilities = model.predict_proba(x_test)[:, 1]
    return {
        "accuracy": float(accuracy_score(y_test, predictions)),
        "precision": float(precision_score(y_test, predictions, zero_division=0)),
        "recall": float(recall_score(y_test, predictions, zero_division=0)),
        "f1_score": float(f1_score(y_test, predictions, zero_division=0)),
        "roc_auc": float(roc_auc_score(y_test, positive_probabilities)),
        "confusion_matrix": confusion_matrix(y_test, predictions).tolist(),
    }


def validate_outputs() -> None:
    """Fail the command clearly if any artifact needed by inference is missing."""
    for path in (MODEL_PATH, METADATA_PATH, PIPELINE_PATH):
        if not path.is_file():
            raise RuntimeError(f"Training output was not created: {path}")
        if path.stat().st_size == 0:
            raise RuntimeError(f"Training output is empty: {path}")

    metadata = json.loads(METADATA_PATH.read_text(encoding="utf-8"))
    if metadata.get("feature_names") != FEATURE_NAMES:
        raise RuntimeError("Generated metadata has an unexpected feature order")

    metrics = metadata.get("metrics")
    required_metrics = ("accuracy", "precision", "recall", "f1_score", "roc_auc")
    if not isinstance(metrics, dict) or any(
        not isinstance(metrics.get(key), (int, float)) for key in required_metrics
    ):
        raise RuntimeError("Generated metadata is missing valid evaluation metrics")

    matrix = metrics.get("confusion_matrix")
    if (
        not isinstance(matrix, list)
        or len(matrix) != 2
        or any(not isinstance(row, list) or len(row) != 2 for row in matrix)
    ):
        raise RuntimeError("Generated metadata has an invalid confusion matrix")


def main(argv: Sequence[str] | None = None) -> None:
    configure_paths(parse_args(argv))
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    print("=" * 64)
    print("Diabetes Classification Experiment - local training")
    print("Educational use only - not a clinical decision tool")
    print(f"Dataset: {DATA_PATH}")
    print(f"Output: {MODELS_DIR}")
    print("=" * 64)

    df = load_dataset()
    print(f"Loaded {len(df)} rows")

    x = df[FEATURE_NAMES]
    y = df["Outcome"]
    x_train_raw, x_test_raw, y_train, y_test = train_test_split(
        x,
        y,
        test_size=TEST_SIZE,
        random_state=RANDOM_STATE,
        stratify=y,
    )

    params = fit_preprocessing(x_train_raw)
    x_train = params["scaler"].transform(
        transform_raw(prepare_missing_values(x_train_raw), params["medians"])
    )
    x_test = params["scaler"].transform(
        transform_raw(prepare_missing_values(x_test_raw), params["medians"])
    )

    model = RandomForestClassifier(
        n_estimators=N_ESTIMATORS,
        max_depth=MAX_DEPTH,
        class_weight="balanced",
        random_state=RANDOM_STATE,
        n_jobs=-1,
    )
    model.fit(x_train, y_train)

    metrics = evaluate(model, x_test, y_test)
    print(
        "Hold-out metrics: "
        f"accuracy={metrics['accuracy']:.4f}, "
        f"precision={metrics['precision']:.4f}, "
        f"recall={metrics['recall']:.4f}, "
        f"f1={metrics['f1_score']:.4f}, "
        f"roc_auc={metrics['roc_auc']:.4f}"
    )

    onnx_model = convert_sklearn(
        model,
        initial_types=[("float_input", FloatTensorType([None, len(FEATURE_NAMES)]))],
        target_opset=12,
        options={id(model): {"zipmap": False}},
    )
    MODEL_PATH.write_bytes(onnx_model.SerializeToString())
    print(f"Wrote {MODEL_PATH}")

    joblib.dump(
        {
            "model": model,
            "scaler": params["scaler"],
            "medians": params["medians"],
            "feature_names": FEATURE_NAMES,
        },
        PIPELINE_PATH,
    )
    print(f"Wrote {PIPELINE_PATH}")

    metadata = {
        "model_name": "Diabetes Classification Experiment",
        "model_version": "1.0.0",
        "feature_names": FEATURE_NAMES,
        "target_name": "Outcome",
        "metrics": metrics,
        "training_date": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "dataset_info": {
            "name": "Pima Indians Diabetes Database",
            "source": "UCI Machine Learning Repository (Plotly datasets mirror)",
            "samples": len(df),
            "features": len(FEATURE_NAMES),
            "target": "Outcome (0 = no diabetes, 1 = diabetes)",
            "description": (
                "768 female patient records, age 21 and older, of Pima Indian heritage. "
                "Zero values in five clinical fields are treated as missing. The held-out "
                "test split uses random_state=42."
            ),
        },
        "scaler": {
            "mean": [float(value) for value in params["scaler"].mean_],
            "scale": [float(value) for value in params["scaler"].scale_],
        },
        "imputer": {
            "columns": ZERO_AS_MISSING,
            "medians": [params["medians"][column] for column in ZERO_AS_MISSING],
        },
        "preprocessing": {
            "zero_as_missing_columns": ZERO_AS_MISSING,
            "missing_value_strategy": "median imputation fit on the training split only",
            "scaling": "StandardScaler over all eight features, fit on the training split only",
        },
        "model_config": {
            "algorithm": "RandomForestClassifier",
            "n_estimators": N_ESTIMATORS,
            "max_depth": MAX_DEPTH,
            "class_weight": "balanced",
            "random_state": RANDOM_STATE,
            "test_size": TEST_SIZE,
        },
        "disclaimer": (
            "This model is for educational purposes only. It is not a medical diagnostic "
            "tool and should not be used for clinical decision-making. Consult a healthcare "
            "professional for medical advice."
        ),
    }
    METADATA_PATH.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    validate_outputs()
    print(f"Wrote {METADATA_PATH}")
    print("Training complete and artifacts validated.")


if __name__ == "__main__":
    main()
