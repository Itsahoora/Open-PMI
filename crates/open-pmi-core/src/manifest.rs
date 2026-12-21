//! # Model Fabric — manifest contract
//!
//! Every model known to Polar Observatory is described by a versioned
//! [`Manifest`]. The manifest is the single source of truth for:
//!
//! * identity (id, name, version, author),
//! * provenance (dataset, training configuration, metrics),
//! * the raw **input schema** the user-facing console renders,
//! * the **feature transforms** that turn raw inputs into the model's
//!   feature vector (fill rules, encoding, scaling),
//! * the **output specification** used to interpret inference results,
//! * the artifact reference and its integrity hash,
//! * runtime requirements and honest limitations.
//!
//! Schema evolution: manifests carry `schema_version`. Version 1 is the
//! contract introduced by the Polar Observatory release. Loaders must
//! accept older schema versions by adapting them (see [`legacy`]) and
//! reject newer ones with a clear upgrade hint instead of guessing.

use std::collections::BTreeMap;
use std::path::{Component, Path};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

/// The manifest schema version implemented by this crate.
pub const MANIFEST_SCHEMA_VERSION: u32 = 1;

/// Artifact formats Polar Observatory can execute.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ArtifactFormat {
    /// ONNX graph executed through ONNX Runtime (native `ort` or ORT Web).
    Onnx,
    /// JSON weights of the built-in browser logistic-regression trainer.
    /// Executed by the browser runtime provider's own evaluator.
    PolarLrJson,
}

impl ArtifactFormat {
    pub fn label(&self) -> &'static str {
        match self {
            ArtifactFormat::Onnx => "ONNX",
            ArtifactFormat::PolarLrJson => "Polar LR (JSON weights)",
        }
    }
}

/// Model task families. Unsupported tasks are rejected honestly at
/// registration time; new families (clustering, ranking, …) extend this
/// enum without invalidating stored manifests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    BinaryClassification,
    MulticlassClassification,
    Regression,
}

impl TaskKind {
    pub fn label(&self) -> &'static str {
        match self {
            TaskKind::BinaryClassification => "binary classification",
            TaskKind::MulticlassClassification => "multiclass classification",
            TaskKind::Regression => "regression",
        }
    }
}

/// Kind of one raw input field rendered by the inference console.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InputKind {
    Integer,
    Float,
    Categorical,
}

/// A single raw input field, as presented to the user.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InputField {
    pub name: String,
    #[serde(default)]
    pub label: Option<String>,
    pub kind: InputKind,
    #[serde(default)]
    pub required: bool,
    /// Numeric inputs may be explicitly null (missing).
    #[serde(default)]
    pub nullable: bool,
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
    /// Allowed values for categorical inputs.
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub default: Option<Json>,
    #[serde(default)]
    pub unit: Option<String>,
}

/// When a fill value is applied to the raw source value.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FillWhen {
    /// Missing / null values are replaced.
    Missing,
    /// Missing values and numeric zeros are replaced (clinical missing codes).
    MissingOrZero,
}

/// A fill value for a feature source.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FillRule {
    pub when: FillWhen,
    pub value: Json,
}

/// How a raw source value becomes a feature value.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Encoding {
    /// Numeric passthrough.
    Identity,
    /// 1.0 when the (case-insensitive) source equals `category`, else 0.0.
    OneHot { category: String },
}

/// Standardization parameters applied after encoding.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct ScaleParams {
    pub mean: f64,
    pub std: f64,
}

/// One column of the model's feature vector.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeatureTransform {
    /// Feature column name, in the exact order the model expects.
    pub name: String,
    /// Raw input field this feature derives from.
    pub source: String,
    #[serde(default)]
    pub fill: Option<FillRule>,
    pub encoding: Encoding,
    #[serde(default)]
    pub scale: Option<ScaleParams>,
}

/// How to interpret the raw output tensors of a model.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OutputSpec {
    /// Rows of class probabilities; `positive_index` selects the positive class.
    BinaryProbability {
        positive_index: usize,
        #[serde(default = "default_threshold")]
        threshold: f64,
    },
    /// Rows of class probabilities for `class_count` classes.
    ClassScores { class_count: usize },
    /// A single scalar prediction per row.
    Regression {},
}

fn default_threshold() -> f64 {
    0.5
}

/// Human readable labels for class indices (optional).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ClassLabels {
    /// Class index (as string key) -> label.
    pub map: BTreeMap<String, String>,
    /// Positive-class label for binary tasks.
    pub positive: Option<String>,
    /// Negative-class label for binary tasks.
    pub negative: Option<String>,
}

/// Reference to the training dataset (for evaluation runs and lineage).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetRef {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub samples: Option<u64>,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    /// How to read the bundled CSV: file name, column renames and the
    /// target column used for held-out evaluation.
    #[serde(default)]
    pub csv: Option<CsvRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CsvRef {
    pub file: String,
    /// Original CSV header -> canonical column name.
    #[serde(default)]
    pub column_map: BTreeMap<String, String>,
    #[serde(default)]
    pub target_column: Option<String>,
}

/// Integrity and location of the executable artifact.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtifactRef {
    /// Path relative to the model directory.
    pub path: String,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub size_bytes: Option<u64>,
}

/// Runtime requirements of the artifact.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeRequirements {
    /// "onnxruntime" or "polar-lr-evaluator".
    #[serde(default)]
    pub backend: String,
    #[serde(default)]
    pub opset: Option<u32>,
    #[serde(default)]
    pub input: Option<TensorSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TensorSpec {
    pub name: Option<String>,
    #[serde(default = "default_dtype")]
    pub dtype: String,
    /// Static dims; null for dynamic batch dimension is encoded as -1.
    #[serde(default)]
    pub shape: Vec<i64>,
}

fn default_dtype() -> String {
    "float32".to_string()
}

/// The full versioned model manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub schema_version: u32,
    /// Stable slug used as the registry key.
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    /// Semver version of this model.
    pub version: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub framework: Option<Json>,
    pub format: ArtifactFormat,
    pub task: TaskKind,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub dataset: Option<DatasetRef>,
    #[serde(default)]
    pub inputs: Vec<InputField>,
    #[serde(default)]
    pub features: Vec<FeatureTransform>,
    pub outputs: OutputSpec,
    #[serde(default)]
    pub metrics: Option<Json>,
    #[serde(default)]
    pub training: Option<Json>,
    #[serde(default)]
    pub artifact: Option<ArtifactRef>,
    #[serde(default)]
    pub runtime: Option<RuntimeRequirements>,
    #[serde(default)]
    pub class_labels: ClassLabels,
    #[serde(default)]
    pub limitations: Option<String>,
    #[serde(default)]
    pub disclaimer: Option<String>,
    #[serde(default)]
    pub training_date: Option<String>,
}

impl Manifest {
    /// Parse and validate a manifest from JSON bytes.
    pub fn from_json_bytes(bytes: &[u8]) -> Result<Manifest> {
        let manifest: Manifest = serde_json::from_slice(bytes)
            .context("manifest is not valid JSON for the Polar Observatory contract")?;
        manifest.validate()?;
        Ok(manifest)
    }

    /// Parse and validate a manifest from a JSON value.
    pub fn from_json_value(value: &Json) -> Result<Manifest> {
        let manifest: Manifest = serde_json::from_value(value.clone())
            .context("manifest does not match the contract")?;
        manifest.validate()?;
        Ok(manifest)
    }

    /// Structural and semantic validation. Everything the registry relies on
    /// at load time is checked here so failures are reported before a model
    /// is ever executed.
    pub fn validate(&self) -> Result<()> {
        if self.schema_version > MANIFEST_SCHEMA_VERSION {
            bail!(
                "manifest schema_version {} is newer than supported version {}; upgrade the application",
                self.schema_version,
                MANIFEST_SCHEMA_VERSION
            );
        }
        if self.schema_version == 0 {
            bail!("manifest schema_version must be >= 1");
        }
        validate_slug(&self.id).context("manifest.id")?;
        if self.name.trim().is_empty() {
            bail!("manifest.name must not be empty");
        }
        if !semver_loose(&self.version) {
            bail!("manifest.version '{}' is not a valid version", self.version);
        }
        if let Some(artifact) = &self.artifact {
            validate_artifact_path(&artifact.path).context("manifest.artifact.path")?;
        }
        if self.inputs.is_empty() {
            bail!("manifest.inputs must not be empty");
        }
        for input in &self.inputs {
            validate_slug_loose(&input.name)
                .with_context(|| format!("manifest input name '{}'", input.name))?;
            if input.kind == InputKind::Categorical && input.options.is_empty() {
                bail!("categorical input '{}' must list options", input.name);
            }
        }
        if self.features.is_empty() {
            bail!("manifest.features must not be empty");
        }
        for feature in &self.features {
            let source = self
                .inputs
                .iter()
                .find(|input| input.name == feature.source)
                .with_context(|| {
                    format!(
                        "feature '{}' references unknown input '{}'",
                        feature.name, feature.source
                    )
                })?;
            if let Encoding::OneHot { category } = &feature.encoding {
                if source.kind != InputKind::Categorical {
                    bail!(
                        "feature '{}' one-hot encodes a non-categorical input",
                        feature.name
                    );
                }
                if !source
                    .options
                    .iter()
                    .any(|option| option.to_lowercase() == category.to_lowercase())
                {
                    bail!(
                        "feature '{}' encodes category '{}' which is not an option of input '{}'",
                        feature.name,
                        category,
                        feature.source
                    );
                }
            }
            if let Some(scale) = feature.scale {
                if !scale.std.is_finite() || scale.std <= 0.0 {
                    bail!("feature '{}' has an invalid scale", feature.name);
                }
            }
        }
        // Consistency between declared tensor width and feature count.
        if self.format == ArtifactFormat::Onnx {
            if let Some(width) = self.runtime_tensor_width() {
                if width != self.features.len() {
                    bail!(
                        "runtime input width {} does not match {} features",
                        width,
                        self.features.len()
                    );
                }
            }
        }
        if let OutputSpec::ClassScores { class_count } = self.outputs {
            if class_count < 2 {
                bail!("class_scores output needs at least 2 classes");
            }
        }
        if self.task == TaskKind::BinaryClassification
            && matches!(self.outputs, OutputSpec::ClassScores { .. })
        {
            bail!("binary classification models must declare a binary_probability output");
        }
        Ok(())
    }

    /// Feature-vector width declared by the runtime tensor spec, if present.
    pub fn runtime_tensor_width(&self) -> Option<usize> {
        self.runtime
            .as_ref()?
            .input
            .as_ref()?
            .shape
            .iter()
            .rfind(|dim| **dim > 0)
            .map(|width| *width as usize)
    }

    pub fn input_field(&self, name: &str) -> Option<&InputField> {
        self.inputs.iter().find(|input| input.name == name)
    }

    pub fn dataset_csv(&self) -> Option<&CsvRef> {
        self.dataset.as_ref()?.csv.as_ref()
    }
}

fn validate_artifact_path(value: &str) -> Result<()> {
    let path = Path::new(value);
    if value.trim().is_empty()
        || value.contains('\\')
        || value.contains(':')
        || path.is_absolute()
        || !path
            .components()
            .any(|component| matches!(component, Component::Normal(_)))
        || value.split('/').any(|part| part.is_empty() || part == "..")
        || path.components().any(|component| {
            matches!(
                component,
                Component::RootDir | Component::Prefix(_) | Component::ParentDir
            )
        })
    {
        bail!("must be a relative path inside the model directory");
    }
    Ok(())
}

/// Validate one model id the same way `Manifest::validate` does, as a
/// standalone check for command boundaries (training specs, reloads) —
/// a model id is later joined onto filesystem paths, so it must be a
/// plain lowercase slug before any path is built from it.
pub fn is_valid_model_id(value: &str) -> bool {
    validate_slug(value).is_ok()
}

fn validate_slug(value: &str) -> Result<()> {
    let valid = value.len() <= 64
        && !value.is_empty()
        && value
            .chars()
            .next()
            .map(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            .unwrap_or(false)
        && value
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    if !valid {
        bail!("'{value}' must be a lowercase slug of [a-z0-9-], starting with a letter or digit");
    }
    Ok(())
}

fn validate_slug_loose(value: &str) -> Result<()> {
    if value.trim().is_empty() {
        bail!("must not be empty");
    }
    if value.chars().any(|c| c.is_whitespace()) {
        bail!("'{value}' must not contain whitespace");
    }
    Ok(())
}

/// Accepts `major.minor.patch` with an optional pre-release suffix
/// (e.g. `1.2.0-rc.1`, `0.9.0-beta`). Not a full semver implementation;
/// deliberately permissive for artifacts produced by external trainers —
/// the same shape the browser twin accepts
/// (`/^\d+\.\d+\.\d+(-[\w.]+)?$/` in models.ts's twin contract).
fn semver_loose(value: &str) -> bool {
    let (core, suffix) = match value.split_once('-') {
        Some((core, suffix)) => (core, Some(suffix)),
        None => (value, None),
    };
    let mut parts = core.splitn(3, '.');
    let mut numeric = 0;
    for part in parts.by_ref() {
        if part.is_empty() || !part.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        numeric += 1;
    }
    if numeric != 3 {
        return false;
    }
    match suffix {
        Some(suffix) => {
            !suffix.is_empty()
                && suffix
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
        }
        None => true,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn minimal_manifest() -> Manifest {
        Manifest {
            schema_version: 1,
            id: "demo".into(),
            name: "Demo".into(),
            description: String::new(),
            version: "1.0.0".into(),
            author: None,
            framework: None,
            format: ArtifactFormat::Onnx,
            task: TaskKind::BinaryClassification,
            tags: vec![],
            dataset: None,
            inputs: vec![
                InputField {
                    name: "size".into(),
                    label: Some("Size".into()),
                    kind: InputKind::Float,
                    required: true,
                    nullable: false,
                    min: Some(0.0),
                    max: Some(100.0),
                    options: vec![],
                    default: Some(Json::from(10.0)),
                    unit: None,
                },
                InputField {
                    name: "color".into(),
                    label: None,
                    kind: InputKind::Categorical,
                    required: true,
                    nullable: false,
                    min: None,
                    max: None,
                    options: vec!["red".into(), "blue".into()],
                    default: Some(Json::from("red")),
                    unit: None,
                },
            ],
            features: vec![
                FeatureTransform {
                    name: "size".into(),
                    source: "size".into(),
                    fill: None,
                    encoding: Encoding::Identity,
                    scale: None,
                },
                FeatureTransform {
                    name: "color_blue".into(),
                    source: "color".into(),
                    fill: None,
                    encoding: Encoding::OneHot {
                        category: "blue".into(),
                    },
                    scale: None,
                },
            ],
            outputs: OutputSpec::BinaryProbability {
                positive_index: 1,
                threshold: 0.5,
            },
            metrics: None,
            training: None,
            artifact: None,
            runtime: None,
            class_labels: ClassLabels::default(),
            limitations: None,
            disclaimer: None,
            training_date: None,
        }
    }

    #[test]
    fn accepts_minimal_manifest() {
        minimal_manifest().validate().expect("valid manifest");
    }

    #[test]
    fn rejects_newer_schema() {
        let mut manifest = minimal_manifest();
        manifest.schema_version = 2;
        let error = manifest.validate().unwrap_err().to_string();
        assert!(error.contains("newer than supported"), "{error}");
    }

    #[test]
    fn rejects_invalid_id() {
        let mut manifest = minimal_manifest();
        manifest.id = "Not A Slug!".into();
        assert!(manifest.validate().is_err());
    }

    #[test]
    fn rejects_invalid_version() {
        let mut manifest = minimal_manifest();
        manifest.version = "one".into();
        assert!(manifest.validate().is_err());
    }

    #[test]
    fn accepts_pre_release_versions() {
        // Regression: the documented contract accepts an optional
        // pre-release suffix; the parser used to reject `1.2.0-rc.1`.
        for version in ["1.2.0-rc.1", "0.9.0-beta", "2.0.0-alpha.3"] {
            let mut manifest = minimal_manifest();
            manifest.version = version.into();
            manifest
                .validate()
                .unwrap_or_else(|error| panic!("rejected {version}: {error}"));
        }
        for version in ["1.2.0-", "1.2.0-rc!", "1.2", "1.x.0"] {
            let mut manifest = minimal_manifest();
            manifest.version = version.into();
            assert!(manifest.validate().is_err(), "accepted {version}");
        }
    }

    #[test]
    fn rejects_artifact_paths_outside_model_directory() {
        for path in [
            "../outside.onnx",
            "/tmp/model.onnx",
            r"..\outside.onnx",
            "C:/model.onnx",
            ".",
        ] {
            let mut manifest = minimal_manifest();
            manifest.artifact = Some(ArtifactRef {
                path: path.into(),
                sha256: None,
                size_bytes: None,
            });
            assert!(
                manifest.validate().is_err(),
                "accepted unsafe artifact path: {path}"
            );
        }
    }

    #[test]
    fn accepts_relative_artifact_path() {
        let mut manifest = minimal_manifest();
        manifest.artifact = Some(ArtifactRef {
            path: "models/model.onnx".into(),
            sha256: None,
            size_bytes: None,
        });
        manifest.validate().expect("safe relative artifact path");
    }

    #[test]
    fn rejects_feature_with_unknown_source() {
        let mut manifest = minimal_manifest();
        manifest.features[0].source = "ghost".into();
        let error = manifest.validate().unwrap_err().to_string();
        assert!(error.contains("ghost"), "{error}");
    }

    #[test]
    fn rejects_one_hot_of_unknown_category() {
        let mut manifest = minimal_manifest();
        manifest.features[1].encoding = Encoding::OneHot {
            category: "green".into(),
        };
        assert!(manifest.validate().is_err());
    }

    #[test]
    fn rejects_width_mismatch() {
        let mut manifest = minimal_manifest();
        manifest.runtime = Some(RuntimeRequirements {
            backend: "onnxruntime".into(),
            opset: Some(12),
            input: Some(TensorSpec {
                name: Some("float_input".into()),
                dtype: "float32".into(),
                shape: vec![-1, 7],
            }),
        });
        let error = manifest.validate().unwrap_err().to_string();
        assert!(error.contains("does not match"), "{error}");
    }

    #[test]
    fn round_trips_through_json() {
        let manifest = minimal_manifest();
        let json = serde_json::to_value(&manifest).expect("serialize");
        let parsed = Manifest::from_json_value(&json).expect("parse");
        assert_eq!(parsed.id, manifest.id);
        assert_eq!(parsed.features.len(), 2);
    }

    #[test]
    fn parses_full_json_document() {
        let document = r#"{
            "schema_version": 1,
            "id": "titanic",
            "name": "Titanic Survival Predictor",
            "version": "1.1.0",
            "format": "onnx",
            "task": "binary_classification",
            "inputs": [
                {"name": "pclass", "kind": "integer", "required": true, "min": 1, "max": 3, "default": 3},
                {"name": "sex", "kind": "categorical", "required": true, "options": ["male", "female"], "default": "male"}
            ],
            "features": [
                {"name": "Pclass", "source": "pclass", "encoding": "identity", "scale": {"mean": 2.3, "std": 0.83}},
                {"name": "Sex_male", "source": "sex", "encoding": {"one_hot": {"category": "male"}}, "scale": {"mean": 0.64, "std": 0.47}}
            ],
            "outputs": {"kind": "binary_probability", "positive_index": 1, "threshold": 0.5},
            "artifact": {"path": "model.onnx", "sha256": "ab", "size_bytes": 10},
            "runtime": {"backend": "onnxruntime", "input": {"name": "float_input", "dtype": "float32", "shape": [-1, 2]}}
        }"#;
        let manifest = Manifest::from_json_bytes(document.as_bytes()).expect("parse full");
        assert_eq!(manifest.id, "titanic");
        assert_eq!(manifest.runtime_tensor_width(), Some(2));
        assert!(manifest.dataset.is_none());
    }
}
