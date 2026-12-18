"""Train the Titanic survival model and export a self-contained ONNX artifact.

The pipeline emits three coordinated outputs into ``<output-dir>/titanic``:

* ``model.onnx`` — the executable graph (zipmap disabled so inference
  receives a plain probability distribution),
* ``manifest.json`` — the schema-1 Polar Observatory manifest describing
  inputs, feature transforms, outputs, metrics, provenance and the
  artifact integrity hash,
* ``metadata.json`` — the legacy metadata document, kept so installed
  applications older than the Polar Observatory release continue to work
  during the update window,
* ``pipeline.joblib`` — the fitted pipeline for Python-side inspection.

The Rust inference engine mirrors the preprocessing here through the
manifest's feature transforms — the manifest is the single source of truth.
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
MAX_DEPTH = 8
MODEL_VERSION = "1.2.0"

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = PROJECT_ROOT / "data" / "titanic.csv"
MODELS_DIR = PROJECT_ROOT / "src-tauri" / "models" / "titanic"
MODEL_PATH = MODELS_DIR / "model.onnx"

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

# Internal rename: raw CSV headers -> the TitleCase training columns.
CSV_COLUMN_MAP = {
    "survived": "Survived",
    "pclass": "Pclass",
    "sex": "Sex",
    "age": "Age",
    "sibsp": "SibSp",
    "parch": "Parch",
    "fare": "Fare",
    "embarked": "Embarked",
}

# What the MANIFEST's dataset.csv.column_map says: raw header -> the
# manifest input name (label column stays canonical).
MANIFEST_COLUMN_MAP = {
    "survived": "Survived",
    "pclass": "pclass",
    "sex": "sex",
    "age": "age",
    "sibsp": "sibsp",
    "parch": "parch",
    "fare": "fare",
    "embarked": "embarked",
}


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
    global DATA_PATH, MODELS_DIR, MODEL_PATH

    data_root = args.data_dir.resolve() if args.data_dir else PROJECT_ROOT / "data"
    output_root = (
        args.output_dir.resolve()
        if args.output_dir
        else PROJECT_ROOT / "src-tauri" / "models"
    )
    DATA_PATH = data_root / "titanic.csv"
    MODELS_DIR = output_root / "titanic"
    MODEL_PATH = MODELS_DIR / "model.onnx"


def load_dataset() -> pd.DataFrame:
    if not DATA_PATH.exists():
        raise SystemExit(
            f"Missing dataset: {DATA_PATH}\n"
            "Download the documented Titanic CSV into the data directory before training."
        )

    df = pd.read_csv(DATA_PATH)
    df = df.rename(columns=CSV_COLUMN_MAP)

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


def manifest_inputs() -> list[dict]:
    return [
        {
            "name": "pclass",
            "label": "Ticket class",
            "kind": "integer",
            "required": True,
            "min": 1,
            "max": 3,
            "default": 3,
            "unit": "class",
        },
        {
            "name": "sex",
            "label": "Sex",
            "kind": "categorical",
            "required": True,
            "options": ["male", "female"],
            "default": "male",
        },
        {
            "name": "age",
            "label": "Age",
            "kind": "float",
            "required": False,
            "nullable": True,
            "min": 0,
            "max": 120,
            "default": 30.0,
            "unit": "years",
        },
        {
            "name": "sibsp",
            "label": "Siblings / spouses aboard",
            "kind": "integer",
            "required": True,
            "min": 0,
            "max": 20,
            "default": 0,
        },
        {
            "name": "parch",
            "label": "Parents / children aboard",
            "kind": "integer",
            "required": True,
            "min": 0,
            "max": 20,
            "default": 0,
        },
        {
            "name": "fare",
            "label": "Ticket fare",
            "kind": "float",
            "required": False,
            "nullable": True,
            "min": 0,
            "max": 1000,
            "default": 32.0,
        },
        {
            "name": "embarked",
            "label": "Embarkation port",
            "kind": "categorical",
            "required": False,
            "options": ["C", "Q", "S"],
            "default": "S",
        },
    ]


def manifest_features(params: dict) -> list[dict]:
    """Feature transforms mirroring `transform_raw` exactly.

    The scale entries come from the fitted StandardScaler: the manifest
    is the single source of truth the Rust engine replays at inference.
    """
    scaler = params["scaler"]
    fill_sources = {
        "Age": {"when": "missing", "value": params["age_median"]},
        "Fare": {"when": "missing", "value": params["fare_median"]},
    }
    encodings = {
        "Pclass": "identity",
        "Age": "identity",
        "SibSp": "identity",
        "Parch": "identity",
        "Fare": "identity",
        "Sex_male": {"one_hot": {"category": "male"}},
        "Embarked_Q": {"one_hot": {"category": "Q"}},
        "Embarked_S": {"one_hot": {"category": "S"}},
    }
    # The embarked fill applies to the raw categorical before one-hot.
    embarked_fill = {"when": "missing", "value": params["embarked_fill"].upper()}

    features = []
    for index, name in enumerate(FEATURE_NAMES):
        source = {
            "Pclass": "pclass",
            "Age": "age",
            "SibSp": "sibsp",
            "Parch": "parch",
            "Fare": "fare",
            "Sex_male": "sex",
            "Embarked_Q": "embarked",
            "Embarked_S": "embarked",
        }[name]
        feature = {
            "name": name,
            "source": source,
            "encoding": encodings[name],
        }
        if name in fill_sources:
            feature["fill"] = fill_sources[name]
        if name in ("Embarked_Q", "Embarked_S"):
            feature["fill"] = embarked_fill
        feature["scale"] = {
            "mean": float(scaler.mean_[index]),
            "std": float(scaler.scale_[index]),
        }
        features.append(feature)
    return features


def validate_outputs() -> None:
    """Fail the command clearly if any artifact needed by inference is missing."""
    for path in (MODEL_PATH, MODELS_DIR / "manifest.json", MODELS_DIR / "metadata.json", MODELS_DIR / "pipeline.joblib"):
        if not path.is_file():
            raise RuntimeError(f"Training output was not created: {path}")
        if path.stat().st_size == 0:
            raise RuntimeError(f"Training output is empty: {path}")

    manifest = json.loads((MODELS_DIR / "manifest.json").read_text(encoding="utf-8"))
    if [feature["name"] for feature in manifest["features"]] != FEATURE_NAMES:
        raise RuntimeError("Generated manifest has an unexpected feature order")

    metrics = manifest.get("metrics")
    required_metrics = ("accuracy", "precision", "recall", "f1_score", "roc_auc")
    if not isinstance(metrics, dict) or any(
        not isinstance(metrics.get(key), (int, float)) for key in required_metrics
    ):
        raise RuntimeError("Generated manifest is missing valid evaluation metrics")


def main(argv: Sequence[str] | None = None) -> None:
    configure_paths(parse_args(argv))
    MODELS_DIR.mkdir(parents=True, exist_ok=True)

    print("=" * 64)
    print("Titanic Survival Predictor - local training")
    print(f"Dataset: {DATA_PATH}")
    print(f"Output: {MODELS_DIR}")
    print("=" * 64)

    progress("load", 10, "loading dataset")
    df = load_dataset()
    print(f"Loaded {len(df)} rows")

    progress("split", 25, f"hold-out split test_size={TEST_SIZE}")
    x_raw = df[RAW_COLUMNS]
    y = df["Survived"]
    x_train_raw, x_test_raw, y_train, y_test = train_test_split(
        x_raw,
        y,
        test_size=TEST_SIZE,
        random_state=RANDOM_STATE,
        stratify=y,
    )

    progress("preprocess", 40, "fitting imputation and scaler on the train split")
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
            "age_median": params["age_median"],
            "fare_median": params["fare_median"],
            "embarked_fill": params["embarked_fill"],
            "feature_names": FEATURE_NAMES,
        },
        MODELS_DIR / "pipeline.joblib",
    )
    print(f"Wrote {MODELS_DIR / 'pipeline.joblib'}")

    training_date = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    dataset_block = {
        "id": "titanic",
        "name": "Titanic - Machine Learning from Disaster",
        "source": (
            "Seaborn sample dataset (seaborn-data/titanic.csv), "
            "derived from the Kaggle Titanic training set"
        ),
        "samples": len(df),
        "target": "Survived",
        "description": (
            f"{len(df)} passenger records with class, sex, age, family counts, fare and "
            "embarkation port. The held-out test split uses random_state=42."
        ),
        "csv": {
            "file": "titanic.csv",
            "column_map": MANIFEST_COLUMN_MAP,
            "target_column": "Survived",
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
        "preprocessing": "median imputation + one-hot + StandardScaler (train-split only)",
        "split": {"test_size": TEST_SIZE, "random_state": RANDOM_STATE, "stratified": True},
    }

    manifest = build_manifest(
        model_id="titanic",
        name="Titanic Survival Predictor",
        description=(
            "Predicts passenger survival from ticket class, sex, age, family counts, "
            "fare and embarkation port using a random forest exported to ONNX."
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
            "map": {"0": "Did not survive", "1": "Survived"},
            "positive": "Survived",
            "negative": "Did not survive",
        },
        tags=["classification", "tabular", "education", "titanic"],
        limitations=(
            "Trained on a single historical passenger manifest; probabilities are "
            "not causal estimates and the model must not be used outside education."
        ),
        training_date=training_date,
    )
    manifest_path = write_manifest(manifest, MODELS_DIR)
    print(f"Wrote {manifest_path}")

    legacy = {
        "model_name": "Titanic Survival Predictor",
        "model_version": MODEL_VERSION,
        "feature_names": FEATURE_NAMES,
        "target_name": "Survived",
        "metrics": metrics,
        "training_date": training_date,
        "dataset_info": {
            "name": dataset_block["name"],
            "source": dataset_block["source"],
            "samples": dataset_block["samples"],
            "features": len(FEATURE_NAMES),
            "target": "Survived (0 = did not survive, 1 = survived)",
            "description": dataset_block["description"],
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
        "model_config": training_config,
    }
    legacy_path = write_legacy_metadata(legacy, MODELS_DIR)
    print(f"Wrote {legacy_path} (legacy compatibility)")

    validate_outputs()
    progress("done", 100, f"python {platform.python_version()}")
    print("Training complete and artifacts validated.")


if __name__ == "__main__":
    main()
