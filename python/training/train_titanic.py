"""Train the Titanic survival model and export a self-contained ONNX artifact.

The preprocessing performed here is mirrored exactly in src-tauri/src/inference.rs.
The metadata.json written beside model.onnx is the single source of truth for
feature order, imputation values and StandardScaler statistics.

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
MAX_DEPTH = 8

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = PROJECT_ROOT / "data" / "titanic.csv"
MODELS_DIR = PROJECT_ROOT / "src-tauri" / "models" / "titanic"
MODEL_PATH = MODELS_DIR / "model.onnx"
METADATA_PATH = MODELS_DIR / "metadata.json"
PIPELINE_PATH = MODELS_DIR / "pipeline.joblib"

RAW_COLUMNS = ["Pclass", "Sex", "Age", "SibSp", "Parch", "Fare", "Embarked"]
FEATURE_NAMES = [
    "Pclass",
    "Age",
    "SibSp",
    "Parch",
    "Fare",
    "Sex_male",
    "Embarked_Q",
    "Embarked_S",
]
IMPUTE_COLUMNS = ["Age", "Fare"]


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train the local Titanic ONNX model.")
    parser.add_argument(
        "--data-dir",
        type=Path,
        help="Directory containing titanic.csv (defaults to the repository data directory).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="Root output directory; artifacts are written to <output-dir>/titanic.",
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
    DATA_PATH = data_root / "titanic.csv"
    MODELS_DIR = output_root / "titanic"
    MODEL_PATH = MODELS_DIR / "model.onnx"
    METADATA_PATH = MODELS_DIR / "metadata.json"
    PIPELINE_PATH = MODELS_DIR / "pipeline.joblib"


def load_dataset() -> pd.DataFrame:
    if not DATA_PATH.exists():
        raise SystemExit(
            f"Missing dataset: {DATA_PATH}\n"
            "Download the documented Titanic CSV into the data directory before training."
        )

    df = pd.read_csv(DATA_PATH)
    rename = {
        "survived": "Survived",
        "pclass": "Pclass",
        "sex": "Sex",
        "age": "Age",
        "sibsp": "SibSp",
        "parch": "Parch",
        "fare": "Fare",
        "embarked": "Embarked",
    }
    df = df.rename(columns=rename)

    required = RAW_COLUMNS + ["Survived"]
    missing = [column for column in required if column not in df.columns]
    if missing:
        raise SystemExit(f"Dataset is missing required columns: {missing}")

    df = df[required].dropna(subset=["Survived"]).copy()
    df["Survived"] = df["Survived"].astype(int)
    df["Pclass"] = df["Pclass"].astype(int)
    df["Sex"] = df["Sex"].astype(str).str.lower()
    df["Embarked"] = df["Embarked"].astype(str).str.upper()
    df["Embarked"] = df["Embarked"].replace({"NAN": np.nan})
    return df


def fit_preprocessing(x_train: pd.DataFrame) -> dict:
    """Fit imputation values and scaling on the training split only."""
    age_median = float(x_train["Age"].median())
    fare_median = float(x_train["Fare"].median())
    embarked_mode = x_train["Embarked"].mode(dropna=True)
    embarked_fill = str(embarked_mode.iloc[0]) if not embarked_mode.empty else "S"

    raw_matrix = transform_raw(
        x_train,
        age_median=age_median,
        fare_median=fare_median,
        embarked_fill=embarked_fill,
    )
    scaler = StandardScaler().fit(raw_matrix)
    return {
        "age_median": age_median,
        "fare_median": fare_median,
        "embarked_fill": embarked_fill,
        "scaler": scaler,
    }


def transform_raw(
    frame: pd.DataFrame,
    *,
    age_median: float,
    fare_median: float,
    embarked_fill: str,
) -> np.ndarray:
    """Convert raw Titanic fields into the exact ONNX input feature order."""
    pclass = frame["Pclass"].to_numpy(dtype=np.float32)
    age = frame["Age"].fillna(age_median).to_numpy(dtype=np.float32)
    sibsp = frame["SibSp"].to_numpy(dtype=np.float32)
    parch = frame["Parch"].to_numpy(dtype=np.float32)
    fare = frame["Fare"].fillna(fare_median).to_numpy(dtype=np.float32)
    sex_male = (frame["Sex"].str.lower() == "male").to_numpy(dtype=np.float32)
    embarked = frame["Embarked"].fillna(embarked_fill).astype(str).str.upper()
    embarked_q = (embarked == "Q").to_numpy(dtype=np.float32)
    embarked_s = (embarked == "S").to_numpy(dtype=np.float32)

    matrix = np.column_stack(
        [pclass, age, sibsp, parch, fare, sex_male, embarked_q, embarked_s]
    ).astype(np.float32)
    if matrix.shape[1] != len(FEATURE_NAMES):
        raise RuntimeError("Titanic feature count mismatch")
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
    print("Titanic Survival Predictor - local training")
    print(f"Dataset: {DATA_PATH}")
    print(f"Output: {MODELS_DIR}")
    print("=" * 64)

    df = load_dataset()
    print(f"Loaded {len(df)} rows")

    x_raw = df[RAW_COLUMNS]
    y = df["Survived"]
    x_train_raw, x_test_raw, y_train, y_test = train_test_split(
        x_raw,
        y,
        test_size=TEST_SIZE,
        random_state=RANDOM_STATE,
        stratify=y,
    )

    params = fit_preprocessing(x_train_raw)
    x_train = params["scaler"].transform(
        transform_raw(
            x_train_raw,
            age_median=params["age_median"],
            fare_median=params["fare_median"],
            embarked_fill=params["embarked_fill"],
        )
    )
    x_test = params["scaler"].transform(
        transform_raw(
            x_test_raw,
            age_median=params["age_median"],
            fare_median=params["fare_median"],
            embarked_fill=params["embarked_fill"],
        )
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
            "age_median": params["age_median"],
            "fare_median": params["fare_median"],
            "embarked_fill": params["embarked_fill"],
            "feature_names": FEATURE_NAMES,
        },
        PIPELINE_PATH,
    )
    print(f"Wrote {PIPELINE_PATH}")

    metadata = {
        "model_name": "Titanic Survival Predictor",
        "model_version": "1.0.0",
        "feature_names": FEATURE_NAMES,
        "target_name": "Survived",
        "metrics": metrics,
        "training_date": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "dataset_info": {
            "name": "Titanic - Machine Learning from Disaster",
            "source": (
                "Seaborn sample dataset (seaborn-data/titanic.csv), "
                "derived from the Kaggle Titanic training set"
            ),
            "samples": len(df),
            "features": len(FEATURE_NAMES),
            "target": "Survived (0 = did not survive, 1 = survived)",
            "description": (
                "891 passenger records with class, sex, age, family counts, fare and "
                "embarkation port. The held-out test split uses random_state=42."
            ),
        },
        "scaler": {
            "mean": [float(value) for value in params["scaler"].mean_],
            "scale": [float(value) for value in params["scaler"].scale_],
        },
        "imputer": {
            "columns": IMPUTE_COLUMNS,
            "medians": [params["age_median"], params["fare_median"]],
        },
        "preprocessing": {
            "raw_columns": RAW_COLUMNS,
            "embarked_fill": params["embarked_fill"],
            "encoding": (
                "Sex_male is 1 for male, 0 otherwise; Embarked_Q and Embarked_S are "
                "one-hot indicators with C as the dropped baseline."
            ),
            "scaling": "StandardScaler over all model features, fit on the training split only",
        },
        "model_config": {
            "algorithm": "RandomForestClassifier",
            "n_estimators": N_ESTIMATORS,
            "max_depth": MAX_DEPTH,
            "class_weight": "balanced",
            "random_state": RANDOM_STATE,
            "test_size": TEST_SIZE,
        },
    }
    METADATA_PATH.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    validate_outputs()
    print(f"Wrote {METADATA_PATH}")
    print("Training complete and artifacts validated.")


if __name__ == "__main__":
    main()
