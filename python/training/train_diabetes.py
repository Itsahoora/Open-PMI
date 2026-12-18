"""Train the Diabetes classification model and export an ONNX artifact.

Outputs (into ``<output-dir>/diabetes``):

* ``model.onnx`` — executable graph (zipmap disabled),
* ``manifest.json`` — schema-1 Polar Observatory manifest,
* ``metadata.json`` — legacy compatibility document,
* ``pipeline.joblib`` — fitted pipeline for Python-side inspection.

Clinical zero codes in five fields are treated as missing and median-
imputed; the manifest's fill rules describe this so the Rust engine and
the browser runtime replay identical preprocessing.
"""

from __future__ import annotations

import argparse
import json
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Sequence

import joblib
import numpy as np
import pandas as pd
import sklearn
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from polar_manifest import (  # noqa: E402
    build_manifest,
    progress,
    write_legacy_metadata,
    write_manifest,
)

RANDOM_STATE = 42
TEST_SIZE = 0.2
N_ESTIMATORS = 120
MAX_DEPTH = 7
MODEL_VERSION = "1.2.0"

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = PROJECT_ROOT / "data" / "diabetes.csv"
MODELS_DIR = PROJECT_ROOT / "src-tauri" / "models" / "diabetes"
MODEL_PATH = MODELS_DIR / "model.onnx"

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
INPUT_NAMES = {
    "Pregnancies": "pregnancies",
    "Glucose": "glucose",
    "BloodPressure": "blood_pressure",
    "SkinThickness": "skin_thickness",
    "Insulin": "insulin",
    "BMI": "bmi",
    "DiabetesPedigreeFunction": "diabetes_pedigree",
    "Age": "age",
}
INPUT_LABELS = {
    "Pregnancies": "Number of pregnancies",
    "Glucose": "Plasma glucose concentration (2h)",
    "BloodPressure": "Diastolic blood pressure",
    "SkinThickness": "Triceps skin fold thickness",
    "Insulin": "2-hour serum insulin",
    "BMI": "Body mass index",
    "DiabetesPedigreeFunction": "Diabetes pedigree function",
    "Age": "Age",
}
ZERO_AS_MISSING = ["Glucose", "BloodPressure", "SkinThickness", "Insulin", "BMI"]


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the local Diabetes ONNX model.")
    parser.add_argument("--data-dir", type=Path, help="Directory containing diabetes.csv.")
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="Root output directory; artifacts are written to <output-dir>/diabetes.",
    )
    return parser.parse_args(argv)


def configure_paths(args: argparse.Namespace) -> None:
    global DATA_PATH, MODELS_DIR, MODEL_PATH

    data_root = args.data_dir.resolve() if args.data_dir else PROJECT_ROOT / "data"
    output_root = (
        args.output_dir.resolve()
        if args.output_dir
        else PROJECT_ROOT / "src-tauri" / "models"
    )
    DATA_PATH = data_root / "diabetes.csv"
    MODELS_DIR = output_root / "diabetes"
    MODEL_PATH = MODELS_DIR / "model.onnx"


def load_dataset() -> pd.DataFrame:
    if not DATA_PATH.exists():
        raise SystemExit(f"Missing dataset: {DATA_PATH}")
    df = pd.read_csv(DATA_PATH)
    required = FEATURE_NAMES + ["Outcome"]
    missing = [column for column in required if column not in df.columns]
    if missing:
        raise SystemExit(f"Dataset is missing required columns: {missing}")
    df = df[required].dropna(subset=["Outcome"]).copy()
    df["Outcome"] = df["Outcome"].astype(int)
    return df


def fit_preprocessing(x_train: pd.DataFrame) -> dict:
    medians = {}
    for column in ZERO_AS_MISSING:
        values = x_train.loc[x_train[column] > 0, column]
        medians[column] = float(values.median()) if not values.empty else 0.0
    scaler = StandardScaler().fit(
        x_train[FEATURE_NAMES]
        .replace({column: {0: np.nan} for column in ZERO_AS_MISSING})
        .fillna(value=medians)
        .to_numpy(dtype=np.float64)
    )
    return {"medians": medians, "scaler": scaler}


def transform(frame: pd.DataFrame, params: dict) -> np.ndarray:
    medians = params["medians"]
    replaced = frame[FEATURE_NAMES].copy()
    for column in ZERO_AS_MISSING:
        replaced[column] = replaced[column].replace({0: medians[column]})
    return replaced.to_numpy(dtype=np.float32)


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


def manifest_features(params: dict) -> list[dict]:
    scaler = params["scaler"]
    features = []
    for index, name in enumerate(FEATURE_NAMES):
        feature = {
            "name": name,
            "source": INPUT_NAMES[name],
            "encoding": "identity",
            "scale": {
                "mean": float(scaler.mean_[index]),
                "std": float(scaler.scale_[index]),
            },
        }
        if name in ZERO_AS_MISSING:
            feature["fill"] = {
                "when": "missing_or_zero",
                "value": params["medians"][name],
            }
        features.append(feature)
    return features


def manifest_inputs() -> list[dict]:
    ranges = {
        "Pregnancies": (0, 20),
        "Glucose": (0, 300),
        "BloodPressure": (0, 200),
        "SkinThickness": (0, 110),
        "Insulin": (0, 900),
        "BMI": (0, 80),
        "DiabetesPedigreeFunction": (0, 3),
        "Age": (1, 120),
    }
    inputs = []
    for name in FEATURE_NAMES:
        minimum, maximum = ranges[name]
        inputs.append(
            {
                "name": INPUT_NAMES[name],
                "label": INPUT_LABELS[name],
                "kind": "float",
                "required": True,
                "min": minimum,
                "max": maximum,
                "default": None,
            }
        )
    return inputs


def validate_outputs() -> None:
    for path in (
        MODEL_PATH,
        MODELS_DIR / "manifest.json",
        MODELS_DIR / "metadata.json",
        MODELS_DIR / "pipeline.joblib",
    ):
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError(f"Training output was not created or is empty: {path}")

    manifest = json.loads((MODELS_DIR / "manifest.json").read_text(encoding="utf-8"))
    if [feature["name"] for feature in manifest["features"]] != FEATURE_NAMES:
        raise RuntimeError("Generated manifest has an unexpected feature order")
    for feature in manifest["features"]:
        if feature["name"] in ZERO_AS_MISSING and not feature.get("fill"):
            raise RuntimeError(
                f"{feature['name']} must carry a missing_or_zero fill rule"
            )


def main(argv: Sequence[str] | None = None) -> None:
    configure_paths(parse_args(argv))
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    print("=" * 64)
    print("Diabetes Classification Experiment - local training")
    print(f"Dataset: {DATA_PATH}")
    print(f"Output: {MODELS_DIR}")
    print("=" * 64)

    progress("load", 10, "loading dataset")
    df = load_dataset()
    print(f"Loaded {len(df)} rows")

    progress("split", 25, f"hold-out split test_size={TEST_SIZE}")
    x_raw = df[FEATURE_NAMES]
    y = df["Outcome"]
    x_train_raw, x_test_raw, y_train, y_test = train_test_split(
        x_raw, y, test_size=TEST_SIZE, random_state=RANDOM_STATE, stratify=y
    )

    progress("preprocess", 40, "median-imputing clinical zeros, fitting the scaler")
    params = fit_preprocessing(x_train_raw)
    x_train = params["scaler"].transform(transform(x_train_raw, params))
    x_test = params["scaler"].transform(transform(x_test_raw, params))

    progress("train", 60, f"RandomForest n_estimators={N_ESTIMATORS} max_depth={MAX_DEPTH}")
    model = RandomForestClassifier(
        n_estimators=N_ESTIMATORS,
        max_depth=MAX_DEPTH,
        class_weight="balanced",
        random_state=RANDOM_STATE,
        n_jobs=-1,
    )
    model.fit(x_train, y_train)

    progress("evaluate", 80, "scoring the held-out split")
    metrics = evaluate(model, x_test, y_test)
    print(
        "Hold-out metrics: "
        f"accuracy={metrics['accuracy']:.4f}, "
        f"precision={metrics['precision']:.4f}, "
        f"recall={metrics['recall']:.4f}, "
        f"f1={metrics['f1_score']:.4f}, "
        f"roc_auc={metrics['roc_auc']:.4f}"
    )

    progress("export", 90, "converting to ONNX (opset 12, zipmap disabled)")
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
        MODELS_DIR / "pipeline.joblib",
    )
    print(f"Wrote {MODELS_DIR / 'pipeline.joblib'}")

    training_date = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    dataset_block = {
        "id": "diabetes",
        "name": "Pima Indians Diabetes Database",
        "source": "UCI Machine Learning Repository (Plotly datasets mirror)",
        "samples": len(df),
        "target": "Outcome",
        "description": (
            f"{len(df)} female patient records, age 21 and older, of Pima Indian "
            "heritage. Zero values in five clinical fields are treated as missing. "
            "The held-out test split uses random_state=42."
        ),
        "csv": {
            "file": "diabetes.csv",
            # Raw header -> manifest input name (label column stays canonical).
            "column_map": {
                **{name: INPUT_NAMES[name] for name in FEATURE_NAMES},
                "Outcome": "Outcome",
            },
            "target_column": "Outcome",
        },
    }
    training_config = {
        "algorithm": "RandomForestClassifier",
        "n_estimators": N_ESTIMATORS,
        "max_depth": MAX_DEPTH,
        "class_weight": "balanced",
        "random_seed": RANDOM_STATE,
        "test_size": TEST_SIZE,
        "hyperparameters": {
            "n_estimators": N_ESTIMATORS,
            "max_depth": MAX_DEPTH,
            "class_weight": "balanced",
        },
        "preprocessing": "clinical-zero median imputation + StandardScaler (train-split only)",
        "split": {"test_size": TEST_SIZE, "random_state": RANDOM_STATE, "stratified": True},
    }

    disclaimer = (
        "This model is for educational purposes only. It is not a medical diagnostic "
        "tool and must not be used for clinical decision-making. Consult a healthcare "
        "professional for medical advice."
    )

    manifest = build_manifest(
        model_id="diabetes",
        name="Diabetes Classification Experiment",
        description=(
            "Binary classification on the Pima Indians Diabetes dataset: predicts "
            "diabetes onset from clinical measurements using a random forest "
            "exported to ONNX."
        ),
        version=MODEL_VERSION,
        task="binary_classification",
        inputs=manifest_inputs(),
        features=manifest_features(params),
        outputs={
            "kind": "binary_probability",
            "positive_index": 1,
            "threshold": 0.5,
        },
        dataset=dataset_block,
        metrics=metrics,
        training=training_config,
        artifact_path="model.onnx",
        artifact_file=MODEL_PATH,
        framework_name="scikit-learn",
        framework_version=sklearn.__version__,
        opset=12,
        class_labels={
            "map": {"0": "No diabetes", "1": "Diabetes"},
            "positive": "Diabetes",
            "negative": "No diabetes",
        },
        tags=["classification", "tabular", "education", "diabetes", "health-teaching"],
        limitations=(
            "Trained on a small 1990s clinical dataset with strong class imbalance and "
            "missing-value codes; unsuitable for any real medical decision."
        ),
        disclaimer=disclaimer,
        training_date=training_date,
    )
    manifest_path = write_manifest(manifest, MODELS_DIR)
    print(f"Wrote {manifest_path}")

    legacy = {
        "model_name": "Diabetes Classification Experiment",
        "model_version": MODEL_VERSION,
        "feature_names": FEATURE_NAMES,
        "target_name": "Outcome",
        "metrics": metrics,
        "training_date": training_date,
        "dataset_info": {
            "name": dataset_block["name"],
            "source": dataset_block["source"],
            "samples": dataset_block["samples"],
            "features": len(FEATURE_NAMES),
            "target": "Outcome (0 = no diabetes, 1 = diabetes)",
            "description": dataset_block["description"],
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
        "model_config": training_config,
        "disclaimer": disclaimer,
    }
    legacy_path = write_legacy_metadata(legacy, MODELS_DIR)
    print(f"Wrote {legacy_path} (legacy compatibility)")

    validate_outputs()
    progress("done", 100, f"python {platform.python_version()}")
    print("Training complete and artifacts validated.")


if __name__ == "__main__":
    main()
