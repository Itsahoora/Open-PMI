"""Shared helpers for Polar Observatory training pipelines.

This module is the Python twin of ``crates/open-pmi-core/src/manifest.rs``:
it builds the versioned model manifest (schema 1) that the Model Fabric
consumes. Keep both sides in sync — the contract tests in the Rust core
and ``python/tools/validate_manifest.py`` guard the invariants.

Training scripts also emit ``[polar:progress]`` lines so the desktop
Training Manager can surface *real* progress parsed from actual process
output. Never fabricate progress numbers.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Sequence

MANIFEST_SCHEMA_VERSION = 1


def progress(step: str, percent: int, detail: str = "") -> None:
    """Emit a machine-readable progress line on stdout.

    The desktop Training Manager parses these lines; percent values must
    reflect real milestones of the pipeline, not estimates dressed as
    measurements.
    """
    payload: dict[str, Any] = {"step": step, "percent": max(0, min(100, int(percent)))}
    if detail:
        payload["detail"] = detail
    print(f"[polar:progress] {json.dumps(payload)}", flush=True)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def build_manifest(
    *,
    model_id: str,
    name: str,
    description: str,
    version: str,
    task: str,
    inputs: Sequence[dict[str, Any]],
    features: Sequence[dict[str, Any]],
    outputs: dict[str, Any],
    dataset: dict[str, Any],
    metrics: dict[str, Any],
    training: dict[str, Any],
    artifact_path: str,
    artifact_file: Path,
    framework_name: str,
    framework_version: str,
    runtime_backend: str = "onnxruntime",
    opset: int | None = None,
    tensor_name: str | None = "float_input",
    class_labels: dict[str, Any] | None = None,
    tags: Sequence[str] = (),
    limitations: str | None = None,
    disclaimer: str | None = None,
    training_date: str | None = None,
) -> dict[str, Any]:
    """Assemble a schema-1 manifest as a plain JSON-ready dict."""
    feature_count = len(features)
    return {
        "schema_version": MANIFEST_SCHEMA_VERSION,
        "id": model_id,
        "name": name,
        "description": description,
        "version": version,
        "author": "Open-PMI training pipeline",
        "framework": {"name": framework_name, "version": framework_version},
        "format": "onnx",
        "task": task,
        "tags": sorted(set(tags)) or ["classification", "education"],
        "dataset": dataset,
        "inputs": list(inputs),
        "features": list(features),
        "outputs": outputs,
        "metrics": metrics,
        "training": training,
        "artifact": {
            "path": artifact_path,
            "sha256": sha256_file(artifact_file),
            "size_bytes": artifact_file.stat().st_size,
        },
        "runtime": {
            "backend": runtime_backend,
            "opset": opset,
            "input": {
                "name": tensor_name,
                "dtype": "float32",
                "shape": [-1, feature_count],
            },
        },
        "class_labels": class_labels or {},
        "limitations": limitations,
        "disclaimer": disclaimer,
        "training_date": training_date,
    }


def write_manifest(manifest: dict[str, Any], models_dir: Path) -> Path:
    """Write ``manifest.json`` beside the artifact, after validating it
    against the same invariants the Rust loader checks."""
    validate_manifest(manifest, source=str(models_dir / "manifest.json"))
    path = models_dir / "manifest.json"
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


def validate_manifest(manifest: dict[str, Any], source: str = "manifest") -> None:
    """Python-side validation of the schema-1 contract (see the Rust core
    for the authoritative implementation; this guards the trainer early)."""
    if manifest.get("schema_version") != MANIFEST_SCHEMA_VERSION:
        raise RuntimeError(f"{source}: schema_version must be {MANIFEST_SCHEMA_VERSION}")

    model_id = manifest.get("id", "")
    if not model_id or model_id != model_id.lower() or " " in model_id:
        raise RuntimeError(f"{source}: id must be a lowercase slug, got {model_id!r}")
    if not set(model_id) <= set("abcdefghijklmnopqrstuvwxyz0123456789-"):
        raise RuntimeError(f"{source}: id contains characters outside [a-z0-9-]: {model_id!r}")

    import re

    if not re.fullmatch(r"\d+\.\d+\.\d+(-[\w.]+)?", manifest.get("version", "")):
        raise RuntimeError(f"{source}: version must be semver-like, got {manifest.get('version')!r}")

    if manifest.get("format") != "onnx":
        raise RuntimeError(f"{source}: this trainer only emits ONNX artifacts")

    task = manifest.get("task")
    if task not in {"binary_classification", "multiclass_classification", "regression"}:
        raise RuntimeError(f"{source}: unsupported task {task!r}")

    inputs = manifest.get("inputs") or []
    features = manifest.get("features") or []
    if not inputs or not features:
        raise RuntimeError(f"{source}: manifest needs inputs and features")
    input_names = {field["name"] for field in inputs}
    for field in inputs:
        if field.get("kind") == "categorical" and not field.get("options"):
            raise RuntimeError(f"{source}: categorical input {field['name']!r} has no options")

    for feature in features:
        if feature["source"] not in input_names:
            raise RuntimeError(
                f"{source}: feature {feature['name']!r} references unknown input "
                f"{feature['source']!r}"
            )
        if "one_hot" in feature.get("encoding", {}):
            category = feature["encoding"]["one_hot"]["category"].lower()
            source_field = next(
                (field for field in inputs if field["name"] == feature["source"]), None
            )
            if source_field is None or not source_field.get("options"):
                raise RuntimeError(
                    f"{source}: one-hot feature {feature['name']!r} references input "
                    f"{feature['source']!r} which is not a categorical input with options"
                )
            options = {option.lower() for option in source_field["options"]}
            if category not in options:
                raise RuntimeError(
                    f"{source}: one-hot category {category!r} is not an option of "
                    f"{feature['source']!r}"
                )
        scale = feature.get("scale")
        if scale and scale.get("std", 0) <= 0:
            raise RuntimeError(f"{source}: feature {feature['name']!r} has an invalid scale")

    runtime_shape = manifest.get("runtime", {}).get("input", {}).get("shape", [])
    static = [dim for dim in runtime_shape if dim and dim > 0]
    if static and static[-1] != len(features):
        raise RuntimeError(
            f"{source}: runtime width {static[-1]} does not match {len(features)} features"
        )

    artifact = manifest.get("artifact") or {}
    if not artifact.get("sha256") or not artifact.get("path"):
        raise RuntimeError(f"{source}: artifact needs a path and an integrity hash")

    if task == "binary_classification" and manifest["outputs"].get("kind") != "binary_probability":
        raise RuntimeError(f"{source}: binary models must declare a binary_probability output")


def write_legacy_metadata(metadata: dict[str, Any], models_dir: Path) -> Path:
    """Keep writing ``metadata.json`` so applications older than this
    release continue to work during the update window."""
    path = models_dir / "metadata.json"
    path.write_text(json.dumps(metadata, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path
