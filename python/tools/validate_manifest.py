"""Validate a Polar Observatory model manifest against the schema-1 contract.

Usage:
    python python/tools/validate_manifest.py src-tauri/models/titanic/manifest.json
    python python/tools/validate_manifest.py --all src-tauri/models

Exit code 0 means the manifest satisfies every invariant the Rust
registry checks; the tool prints each violation otherwise. It is the
Python-side twin of the Rust core's `Manifest::validate` and is used by
CI and the model-import documentation.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SUPPORTED_TASKS = {"binary_classification", "multiclass_classification", "regression"}
SUPPORTED_FORMATS = {"onnx", "polar-lr-json"}


class Violations(list):
    def add(self, message: str) -> None:
        self.append(message)


def validate(manifest: dict, source: str) -> Violations:
    problems = Violations()

    if manifest.get("schema_version") != 1:
        problems.add(f"{source}: schema_version must be 1, got {manifest.get('schema_version')!r}")
        return problems

    model_id = manifest.get("id", "")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", model_id or ""):
        problems.add(f"{source}: id must be a lowercase [a-z0-9-] slug, got {model_id!r}")
    if not str(manifest.get("name", "")).strip():
        problems.add(f"{source}: name must not be empty")
    if not re.fullmatch(r"\d+\.\d+\.\d+(-[\w.]+)?", str(manifest.get("version", ""))):
        problems.add(f"{source}: version must be semver-like, got {manifest.get('version')!r}")

    fmt = manifest.get("format")
    if fmt not in SUPPORTED_FORMATS:
        problems.add(f"{source}: unsupported format {fmt!r} (expected one of {sorted(SUPPORTED_FORMATS)})")

    task = manifest.get("task")
    if task not in SUPPORTED_TASKS:
        problems.add(f"{source}: unsupported task {task!r}; supported: {sorted(SUPPORTED_TASKS)}")

    inputs = manifest.get("inputs") or []
    features = manifest.get("features") or []
    outputs = manifest.get("outputs") or {}
    if not inputs:
        problems.add(f"{source}: inputs must not be empty")
    if not features:
        problems.add(f"{source}: features must not be empty")

    input_by_name: dict[str, dict] = {}
    for field in inputs:
        name = field.get("name")
        if not name or not str(name).strip():
            problems.add(f"{source}: every input needs a name")
            continue
        if name in input_by_name:
            problems.add(f"{source}: duplicate input name {name!r}")
        input_by_name[name] = field
        kind = field.get("kind")
        if kind not in {"integer", "float", "categorical"}:
            problems.add(f"{source}: input {name!r} has unknown kind {kind!r}")
        if kind == "categorical" and not field.get("options"):
            problems.add(f"{source}: categorical input {name!r} lists no options")
        for bound in ("min", "max"):
            value = field.get(bound)
            if value is not None and not isinstance(value, (int, float)):
                problems.add(f"{source}: input {name!r} {bound} must be numeric or null")

    seen_feature_names: set[str] = set()
    for feature in features:
        name = feature.get("name")
        source_input = feature.get("source")
        if not name:
            problems.add(f"{source}: every feature needs a name")
            continue
        if name in seen_feature_names:
            problems.add(f"{source}: duplicate feature name {name!r}")
        seen_feature_names.add(name)
        field = input_by_name.get(source_input)
        if field is None:
            problems.add(f"{source}: feature {name!r} references unknown input {source_input!r}")
            continue
        encoding = feature.get("encoding")
        if encoding == "identity" and field["kind"] == "categorical":
            problems.add(
                f"{source}: feature {name!r} identity-encodes categorical input {source_input!r}"
            )
        if isinstance(encoding, dict) and "one_hot" in encoding:
            if field["kind"] != "categorical":
                problems.add(
                    f"{source}: feature {name!r} one-hot encodes non-categorical input {source_input!r}"
                )
                continue
            category = str(encoding["one_hot"].get("category", ""))
            options = {str(option).lower() for option in field.get("options", [])}
            if category.lower() not in options:
                problems.add(
                    f"{source}: one-hot category {category!r} is not an option of {source_input!r}"
                )
        if not isinstance(encoding, (str, dict)):
            problems.add(f"{source}: feature {name!r} has an invalid encoding")
        fill = feature.get("fill")
        if isinstance(fill, dict):
            if fill.get("when") not in {"missing", "missing_or_zero"}:
                problems.add(f"{source}: feature {name!r} has an unknown fill rule")
            if "value" not in fill:
                problems.add(f"{source}: feature {name!r} fill has no value")
        scale = feature.get("scale")
        if isinstance(scale, dict):
            if not isinstance(scale.get("mean"), (int, float)):
                problems.add(f"{source}: feature {name!r} scale.mean must be numeric")
            std = scale.get("std")
            if not isinstance(std, (int, float)) or std <= 0:
                problems.add(f"{source}: feature {name!r} scale.std must be > 0")

    kind = outputs.get("kind")
    if kind == "binary_probability":
        if task != "binary_classification":
            problems.add(
                f"{source}: binary_probability output requires task binary_classification"
            )
        if not isinstance(outputs.get("positive_index"), int):
            problems.add(f"{source}: binary_probability needs an integer positive_index")
        threshold = outputs.get("threshold", 0.5)
        if not isinstance(threshold, (int, float)) or not 0 < threshold < 1:
            problems.add(f"{source}: threshold must lie strictly between 0 and 1")
    elif kind == "class_scores":
        if not isinstance(outputs.get("class_count"), int) or outputs["class_count"] < 2:
            problems.add(f"{source}: class_scores needs class_count >= 2")
        if task != "multiclass_classification":
            problems.add(
                f"{source}: class_scores output requires task multiclass_classification"
            )
    elif kind == "regression":
        if task != "regression":
            problems.add(f"{source}: regression output requires task regression")
    else:
        problems.add(f"{source}: unknown output kind {kind!r}")

    runtime = manifest.get("runtime") or {}
    tensor = runtime.get("input") or {}
    shape = tensor.get("shape") or []
    static = [dim for dim in shape if isinstance(dim, int) and dim > 0]
    if static and static[-1] != len(features):
        problems.add(
            f"{source}: runtime input width {static[-1]} does not match {len(features)} features"
        )

    if fmt == "onnx":
        artifact = manifest.get("artifact") or {}
        if not artifact.get("path"):
            problems.add(f"{source}: onnx manifests must reference an artifact path")
        if not artifact.get("sha256"):
            problems.add(
                f"{source}: onnx manifests must pin the artifact sha256 (integrity is enforced)"
            )
        if not re.fullmatch(r"[0-9a-f]{64}", str(artifact.get("sha256", ""))):
            problems.add(f"{source}: artifact sha256 must be lowercase hex of 64 characters")
        if isinstance(artifact.get("size_bytes"), int) and artifact["size_bytes"] <= 0:
            problems.add(f"{source}: artifact size_bytes must be positive")

    for key in ("limitations", "disclaimer"):
        value = manifest.get(key)
        if value is not None and not isinstance(value, str):
            problems.add(f"{source}: {key} must be a string when present")

    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="manifest.json to validate")
    parser.add_argument(
        "--all",
        action="store_true",
        help="treat the argument as a models root and validate every manifest in it",
    )
    args = parser.parse_args()

    problems: Violations = Violations()
    targets: list[Path]
    if args.all:
        targets = sorted(args.manifest.glob("*/manifest.json"))
        if not targets:
            print(f"No manifests under {args.manifest}", file=sys.stderr)
            return 1
    else:
        targets = [args.manifest]

    for path in targets:
        try:
            manifest = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            problems.add(f"{path}: unreadable manifest ({error})")
            continue
        problems.extend(validate(manifest, str(path)))

    if problems:
        for problem in problems:
            print(f"FAIL {problem}")
        print(f"\n{len(problems)} violation(s) across {len(targets)} manifest(s).")
        return 1
    print(f"OK — {len(targets)} manifest(s) satisfy the schema-1 contract.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
