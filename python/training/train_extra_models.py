"""Train two small, reproducible educational classifiers for the catalog."""

from __future__ import annotations

import argparse
import joblib
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.datasets import load_iris, load_wine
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
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType

sys.path.insert(0, str(Path(__file__).resolve().parent))
from polar_manifest import build_manifest, progress, write_manifest  # noqa: E402

PROJECT_ROOT = Path(__file__).resolve().parents[2]
RANDOM_STATE = 42


def train_model(
    *,
    model_id: str,
    display_name: str,
    description: str,
    dataset_name: str,
    dataset_source: str,
    frame: pd.DataFrame,
    target: np.ndarray,
    positive_class: int,
    positive_label: str,
    negative_label: str,
    tags: list[str],
    output_root: Path,
    data_root: Path,
) -> None:
    feature_names = [re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_") for name in frame.columns]
    samples = pd.DataFrame(frame.to_numpy(dtype=np.float64), columns=feature_names)
    labels = (np.asarray(target) == positive_class).astype(np.int64)
    samples["target"] = labels

    data_directory = data_root
    public_data_directory = PROJECT_ROOT / "public" / "data"
    data_directory.mkdir(parents=True, exist_ok=True)
    public_data_directory.mkdir(parents=True, exist_ok=True)
    csv_name = f"{model_id}.csv"
    samples.to_csv(data_directory / csv_name, index=False)
    samples.to_csv(public_data_directory / csv_name, index=False)

    x = samples[feature_names].to_numpy(dtype=np.float32)
    x_train, x_test, y_train, y_test = train_test_split(
        x,
        labels,
        test_size=0.2,
        random_state=RANDOM_STATE,
        stratify=labels,
    )
    model = RandomForestClassifier(
        n_estimators=120,
        max_depth=8,
        class_weight="balanced",
        random_state=RANDOM_STATE,
        n_jobs=1,
    )
    model.fit(x_train, y_train)
    predictions = model.predict(x_test)
    probabilities = model.predict_proba(x_test)[:, 1]
    metrics = {
        "accuracy": float(accuracy_score(y_test, predictions)),
        "precision": float(precision_score(y_test, predictions, zero_division=0)),
        "recall": float(recall_score(y_test, predictions, zero_division=0)),
        "f1_score": float(f1_score(y_test, predictions, zero_division=0)),
        "roc_auc": float(roc_auc_score(y_test, probabilities)),
        "confusion_matrix": confusion_matrix(y_test, predictions).tolist(),
    }

    model_directory = output_root / model_id
    model_directory.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model}, model_directory / "pipeline.joblib")
    artifact_path = model_directory / "model.onnx"
    onnx_model = convert_sklearn(
        model,
        initial_types=[("float_input", FloatTensorType([None, len(feature_names)]))],
        target_opset=12,
        options={id(model): {"zipmap": False}},
    )
    artifact_path.write_bytes(onnx_model.SerializeToString())

    inputs = []
    features = []
    for index, name in enumerate(feature_names):
        column = x[:, index]
        inputs.append(
            {
                "name": name,
                "label": str(frame.columns[index]),
                "kind": "float",
                "required": True,
                "min": float(column.min()),
                "max": float(column.max()),
                "default": float(column.mean()),
            }
        )
        features.append({"name": name, "source": name, "encoding": "identity"})

    manifest = build_manifest(
        model_id=model_id,
        name=display_name,
        description=description,
        version="1.0.0",
        task="binary_classification",
        inputs=inputs,
        features=features,
        outputs={"kind": "binary_probability", "positive_index": 1, "threshold": 0.5},
        dataset={
            "id": model_id,
            "name": dataset_name,
            "source": dataset_source,
            "samples": len(samples),
            "target": "target",
            "description": f"Educational one-versus-rest classification over {len(samples)} public records.",
            "csv": {"file": csv_name, "target_column": "target"},
        },
        metrics=metrics,
        training={
            "algorithm": "RandomForestClassifier",
            "n_estimators": 120,
            "max_depth": 8,
            "class_weight": "balanced",
            "random_seed": RANDOM_STATE,
            "test_size": 0.2,
            "preprocessing": "none; raw numeric features",
        },
        artifact_path="model.onnx",
        artifact_file=artifact_path,
        framework_name="scikit-learn",
        framework_version=sklearn.__version__,
        opset=12,
        class_labels={"map": {"0": negative_label, "1": positive_label}, "positive": positive_label, "negative": negative_label},
        tags=tags,
        limitations="Educational benchmark trained on a small public dataset; not suitable for consequential decisions.",
        training_date=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )
    write_manifest(manifest, model_directory)


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the Iris and Wine example models.")
    parser.add_argument(
        "--data-dir",
        type=Path,
        help="Root data directory for the emitted CSVs (defaults to the repository data directory).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        help="Root output directory; artifacts are written to <output-dir>/<model-id>.",
    )
    args = parser.parse_args()
    data_root = args.data_dir.resolve() if args.data_dir else PROJECT_ROOT / "data"
    output_root = (
        args.output_dir.resolve()
        if args.output_dir
        else PROJECT_ROOT / "src-tauri" / "models"
    )
    progress("load", 10, "loading scikit-learn's bundled public datasets")

    iris = load_iris(as_frame=True)
    train_model(
        output_root=output_root,
        data_root=data_root,
        model_id="iris-setosa",
        display_name="Iris Setosa Predictor",
        description="Classifies whether an Iris flower is Setosa from four measured sepal and petal dimensions.",
        dataset_name="Iris dataset",
        dataset_source="scikit-learn bundled dataset; originally published by R. A. Fisher (1936)",
        frame=iris.data,
        target=iris.target.to_numpy(),
        positive_class=0,
        positive_label="Setosa",
        negative_label="Not Setosa",
        tags=["classification", "education", "iris", "tabular"],
    )

    wine = load_wine(as_frame=True)
    train_model(
        output_root=output_root,
        data_root=data_root,
        model_id="wine-class",
        display_name="Wine Class Predictor",
        description="Classifies whether a wine sample belongs to class 0 using 13 measured chemical properties.",
        dataset_name="UCI Wine recognition dataset",
        dataset_source="scikit-learn bundled dataset; UCI Machine Learning Repository",
        frame=wine.data,
        target=wine.target.to_numpy(),
        positive_class=0,
        positive_label="Class 0",
        negative_label="Other classes",
        tags=["classification", "education", "tabular", "wine"],
    )
    progress("complete", 100, "wrote Iris and Wine ONNX models and manifests")


if __name__ == "__main__":
    main()
