"""End-to-end retraining lifecycle verification (Titanic + Diabetes).

Reproduces the exact reported failure the way a user hits it, against
real artifacts, in a temporary models root driven exactly the way the
desktop Training Manager drives the Python pipelines (``--data-dir`` and
an isolated ``.staging-<id>`` root as ``--output-dir``):

1. the bundled baseline model loads and infers,
2. a scikit-learn retraining run completes into the staging root,
3. every artifact exists and the manifest hash matches the file,
4. the staged output is promoted atomically (the same backup/rollback
   rename sequence ``crates/open-pmi-core/src/artifact.rs`` performs),
5. the *newly trained* model loads and infers from the final registry
   path (real ONNX Runtime sessions, manifest-driven preprocessing),
6. repeated retraining works,
7. a failed training run leaves the previous model untouched,
8. a tampered staged output is rejected before any swap.

Requires the training dependencies plus onnxruntime::

    pip install -r python/requirements.txt onnxruntime
    python python/tools/verify_training_lifecycle.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PROJECT_ROOT / "python" / "tools"))

# Reuses the independent manifest/inference verifier so the fresh model
# is checked by the same replay used by CI, not by a new re-implementation.
from verify_manifest_inference import verify_model  # noqa: E402

DATA_DIR = PROJECT_ROOT / "data"
PIPELINES = [
    ("titanic", "train_titanic.py"),
    ("diabetes", "train_diabetes.py"),
]
EXPECTED_FEATURES = {
    "titanic": [
        "Pclass",
        "Age",
        "SibSp",
        "Parch",
        "Fare",
        "Sex_male",
        "Embarked_Q",
        "Embarked_S",
    ],
    "diabetes": [
        "Pregnancies",
        "Glucose",
        "BloodPressure",
        "SkinThickness",
        "Insulin",
        "BMI",
        "DiabetesPedigreeFunction",
        "Age",
    ],
}
ARTIFACT_FILES = ("model.onnx", "manifest.json", "metadata.json", "pipeline.joblib")


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def train(model_id: str, script: str, models_root: Path, data_dir: Path | None = None) -> tuple[int, Path]:
    """Run one training job the way the desktop Training Manager does:
    the dataset directory plus an isolated staging root as output."""
    staging_root = models_root / f".staging-{model_id}"
    result = subprocess.run(
        [
            sys.executable,
            str(PROJECT_ROOT / "python" / "training" / script),
            "--data-dir",
            str(data_dir or DATA_DIR),
            "--output-dir",
            str(staging_root),
        ],
        capture_output=True,
        text=True,
        cwd=PROJECT_ROOT,
        check=False,
    )
    if result.returncode != 0:
        print(result.stdout)
        print(result.stderr)
    return result.returncode, staging_root


def check_staged(staging_root: Path, model_id: str) -> dict:
    """Assert the staged output is complete and internally consistent."""
    staged = staging_root / model_id
    for name in ARTIFACT_FILES:
        path = staged / name
        if not path.is_file() or path.stat().st_size == 0:
            raise ValueError(f"staged output is missing or empty: {path}")
    manifest = json.loads((staged / "manifest.json").read_text(encoding="utf-8"))
    if manifest["id"] != model_id:
        raise ValueError(f"staged manifest id {manifest['id']!r} != {model_id!r}")
    features = [feature["name"] for feature in manifest["features"]]
    if features != EXPECTED_FEATURES[model_id]:
        raise ValueError(f"unexpected feature order: {features}")
    if manifest["artifact"]["sha256"] != sha256_of(staged / "model.onnx"):
        raise ValueError("staged manifest hash does not match the staged artifact")
    if manifest["artifact"]["size_bytes"] != (staged / "model.onnx").stat().st_size:
        raise ValueError("staged manifest size does not match the staged artifact")
    return manifest


def promote(models_root: Path, model_id: str) -> None:
    """Mirror of ``open_pmi_core::promote_trained_dir``: validate the
    staged output, then swap it into the live directory with a backup and
    rollback. The Rust unit tests are the authoritative specification;
    this mirror proves the layout contract end-to-end."""
    check_staged(models_root / f".staging-{model_id}", model_id)
    staged = models_root / f".staging-{model_id}" / model_id
    target = models_root / model_id
    backup = models_root / f".previous-{model_id}"
    if backup.exists():
        shutil.rmtree(backup)
    if target.exists():
        target.rename(backup)
        try:
            staged.rename(target)
        except OSError:
            backup.rename(target)
            raise
    else:
        staged.rename(target)
    if backup.exists():
        shutil.rmtree(backup)
    staging_root = models_root / f".staging-{model_id}"
    if staging_root.exists():
        shutil.rmtree(staging_root)


def assert_loads_and_infers(model_id: str, models_root: Path) -> None:
    """The shared verifier loads the model with a real ONNX Runtime
    session, replays the manifest preprocessing against the dataset and
    cross-checks the pipeline probabilities."""
    problems = verify_model(model_id, models_root, DATA_DIR)
    if problems:
        raise ValueError("; ".join(problems))


def verify_model_lifecycle(model_id: str, script: str, models_root: Path) -> None:
    # 1-2: the bundled baseline works before any retraining.
    shutil.copytree(PROJECT_ROOT / "public" / "models" / model_id, models_root / model_id)
    assert_loads_and_infers(model_id, models_root)
    print(f"OK {model_id}: bundled baseline loads and infers")

    # 3: retrain with scikit-learn into the staging root.
    code, staging_root = train(model_id, script, models_root)
    if code != 0:
        raise ValueError(f"retraining exited with code {code}")
    check_staged(staging_root, model_id)
    print(f"OK {model_id}: retraining wrote complete artifacts (hash + feature order verified)")

    # 4-7: promote, then load and run inference on the NEW model.
    promote(models_root, model_id)
    manifest = json.loads((models_root / model_id / "manifest.json").read_text(encoding="utf-8"))
    if manifest["id"] != model_id:
        raise ValueError(f"retraining changed the model identity: {manifest['id']!r}")
    assert_loads_and_infers(model_id, models_root)
    print(f"OK {model_id}: retrained model loads and infers from the registry path")

    # 8: repeated retraining.
    code, staging_root = train(model_id, script, models_root)
    if code != 0:
        raise ValueError(f"repeated retraining exited with code {code}")
    check_staged(staging_root, model_id)
    promote(models_root, model_id)
    assert_loads_and_infers(model_id, models_root)
    print(f"OK {model_id}: repeated retraining works")

    # 9: a failed training run must leave the previous model intact.
    live_onnx = (models_root / model_id / "model.onnx").read_bytes()
    code, staging_root = train(model_id, script, models_root, data_dir=models_root / "no-such-dir")
    if code == 0:
        raise ValueError("training against a missing dataset must fail")
    if (models_root / model_id / "model.onnx").read_bytes() != live_onnx:
        raise ValueError("a failed training run modified the live model")
    if staging_root.exists():
        shutil.rmtree(staging_root)
    print(f"OK {model_id}: failed training leaves the previous model intact")

    # 10: a tampered staged output is rejected before the swap.
    code, staging_root = train(model_id, script, models_root)
    if code != 0:
        raise ValueError(f"retraining exited with code {code}")
    tampered_path = staging_root / model_id / "manifest.json"
    tampered = json.loads(tampered_path.read_text(encoding="utf-8"))
    tampered["artifact"]["sha256"] = "0" * 64
    tampered_path.write_text(json.dumps(tampered, indent=2), encoding="utf-8")
    try:
        promote(models_root, model_id)
    except ValueError:
        pass
    else:
        raise ValueError("a tampered staged artifact was promoted")
    if (models_root / model_id / "model.onnx").read_bytes() != live_onnx:
        raise ValueError("a rejected staging swap modified the live model")
    shutil.rmtree(staging_root)
    print(f"OK {model_id}: tampered staging is rejected; previous model intact")


def main() -> int:
    failures: list[str] = []
    with tempfile.TemporaryDirectory(prefix="open-pmi-lifecycle-") as temporary:
        models_root = Path(temporary) / "models"
        models_root.mkdir(parents=True)
        for model_id, script in PIPELINES:
            try:
                verify_model_lifecycle(model_id, script, models_root)
            except (ValueError, OSError) as error:
                failures.append(f"{model_id}: {error}")
    if failures:
        print()
        for failure in failures:
            print(f"FAIL {failure}")
        return 1
    print("\nOK — retraining lifecycle verified for Titanic and Diabetes.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
