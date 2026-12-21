//! # Model Fabric — legacy metadata adapter
//!
//! Existing installations (pre-Polar Observatory) ship `metadata.json`
//! files written by the original training scripts. The updater must not
//! invalidate them: this adapter reconstructs a schema-version-1
//! [`Manifest`] from a legacy document so old model directories keep
//! working after the application updates.
//!
//! The adapter covers exactly the two legacy projects (titanic, diabetes)
//! whose preprocessing is mirrored in the original Rust engine. Unknown
//! legacy documents are rejected — guessing an encoding would be
//! dishonest.

use anyhow::{bail, Context, Result};
use serde_json::Value as Json;

use crate::manifest::{
    ArtifactFormat, ClassLabels, CsvRef, DatasetRef, Encoding, FeatureTransform, FillRule,
    FillWhen, InputField, InputKind, Manifest, OutputSpec, RuntimeRequirements, TaskKind,
    TensorSpec,
};

/// Canonical id of a legacy model directory.
const LEGACY_TITANIC_ID: &str = "titanic";
const LEGACY_DIABETES_ID: &str = "diabetes";

/// Build a v1 manifest from a legacy `metadata.json` document.
///
/// `model_id` is the directory name; the document must carry a
/// recognized `model_name`.
pub fn manifest_from_legacy(model_id: &str, document: &Json) -> Result<Manifest> {
    let feature_names = string_array(document, &["feature_names"])?;
    if feature_names.is_empty() {
        bail!("legacy metadata has an empty feature_names list");
    }

    let scaler_mean = number_array(document, &["scaler", "mean"])?;
    let scaler_scale = number_array(document, &["scaler", "scale"])?;
    if scaler_mean.len() != feature_names.len() || scaler_scale.len() != feature_names.len() {
        bail!("legacy scaler arrays do not match feature_names");
    }

    let imputer_columns = string_array(document, &["imputer", "columns"])?;
    let imputer_medians = number_array(document, &["imputer", "medians"])?;
    if imputer_columns.len() != imputer_medians.len() {
        bail!("legacy imputer arrays are inconsistent");
    }

    let model_name = document
        .get("model_name")
        .and_then(Json::as_str)
        .unwrap_or(model_id)
        .to_string();
    let model_version = document
        .get("model_version")
        .and_then(Json::as_str)
        .unwrap_or("1.0.0")
        .to_string();
    let training_date = document
        .get("training_date")
        .and_then(Json::as_str)
        .map(str::to_string);

    let dataset_info = document.get("dataset_info");
    let samples = dataset_info
        .and_then(|info| info.get("samples"))
        .and_then(Json::as_u64);
    let dataset_name = dataset_info
        .and_then(|info| info.get("name"))
        .and_then(Json::as_str)
        .unwrap_or(model_id)
        .to_string();
    let dataset_source = dataset_info
        .and_then(|info| info.get("source"))
        .and_then(Json::as_str)
        .unwrap_or_default()
        .to_string();
    let dataset_description = dataset_info
        .and_then(|info| info.get("description"))
        .and_then(Json::as_str)
        .map(str::to_string);
    let target_name = document
        .get("target_name")
        .and_then(Json::as_str)
        .unwrap_or("target")
        .to_string();

    let disclaimer = document
        .get("disclaimer")
        .and_then(Json::as_str)
        .map(str::to_string);

    let metrics = document.get("metrics").cloned();
    let training = document.get("model_config").cloned();

    let (inputs, features, csv, class_labels) = match model_id {
        LEGACY_TITANIC_ID => {
            titanic_contract(&feature_names, &scaler_mean, &scaler_scale, document)?
        }
        LEGACY_DIABETES_ID => diabetes_contract(
            &feature_names,
            &scaler_mean,
            &scaler_scale,
            &imputer_columns,
            &imputer_medians,
        )?,
        other => bail!(
            "legacy metadata for '{other}' has no known preprocessing contract; \
             retrain the model to produce a manifest.json"
        ),
    };

    let manifest = Manifest {
        schema_version: 1,
        id: model_id.to_string(),
        name: model_name,
        description: format!(
            "Imported from a legacy metadata.json (model {} v{}).",
            model_id, model_version
        ),
        version: model_version,
        author: Some("Open-PMI training pipeline".to_string()),
        framework: Some(Json::from("scikit-learn")),
        format: ArtifactFormat::Onnx,
        task: TaskKind::BinaryClassification,
        tags: vec![
            "classification".to_string(),
            "legacy-import".to_string(),
            model_id.to_string(),
        ],
        dataset: Some(DatasetRef {
            id: model_id.to_string(),
            name: dataset_name,
            source: dataset_source,
            samples,
            target: Some(target_name),
            description: dataset_description,
            csv: Some(csv),
        }),
        inputs,
        features,
        outputs: OutputSpec::BinaryProbability {
            positive_index: 1,
            threshold: 0.5,
        },
        metrics,
        training,
        artifact: Some(crate::manifest::ArtifactRef {
            path: "model.onnx".to_string(),
            sha256: None,
            size_bytes: None,
        }),
        runtime: Some(RuntimeRequirements {
            backend: "onnxruntime".to_string(),
            opset: Some(12),
            input: Some(TensorSpec {
                name: Some("float_input".to_string()),
                dtype: "float32".to_string(),
                shape: vec![-1, feature_names.len() as i64],
            }),
        }),
        class_labels,
        limitations: Some(
            "Legacy artifact: no integrity hash was recorded when this model was trained."
                .to_string(),
        ),
        disclaimer,
        training_date,
    };
    manifest.validate()?;
    Ok(manifest)
}

fn median_for(imputer_columns: &[String], medians: &[f64], column: &str) -> Option<f64> {
    imputer_columns
        .iter()
        .position(|name| name == column)
        .and_then(|index| medians.get(index).copied())
}

fn titanic_contract(
    feature_names: &[String],
    means: &[f64],
    scales: &[f64],
    document: &Json,
) -> Result<(Vec<InputField>, Vec<FeatureTransform>, CsvRef, ClassLabels)> {
    let age_median = median_for(
        &string_array(document, &["imputer", "columns"])?,
        &number_array(document, &["imputer", "medians"])?,
        "Age",
    )
    .context("legacy titanic metadata has no Age median")?;
    let fare_median = median_for(
        &string_array(document, &["imputer", "columns"])?,
        &number_array(document, &["imputer", "medians"])?,
        "Fare",
    )
    .context("legacy titanic metadata has no Fare median")?;
    let embarked_fill = document
        .pointer("/preprocessing/embarked_fill")
        .and_then(Json::as_str)
        .unwrap_or("S")
        .to_uppercase();

    let inputs = vec![
        InputField {
            name: "pclass".into(),
            label: Some("Ticket class".into()),
            kind: InputKind::Integer,
            required: true,
            nullable: false,
            min: Some(1.0),
            max: Some(3.0),
            options: vec![],
            default: Some(Json::from(3)),
            unit: None,
        },
        InputField {
            name: "sex".into(),
            label: Some("Sex".into()),
            kind: InputKind::Categorical,
            required: true,
            nullable: false,
            min: None,
            max: None,
            options: vec!["male".into(), "female".into()],
            default: Some(Json::from("male")),
            unit: None,
        },
        InputField {
            name: "age".into(),
            label: Some("Age".into()),
            kind: InputKind::Float,
            required: false,
            nullable: true,
            min: Some(0.0),
            max: Some(120.0),
            options: vec![],
            default: Some(Json::from(30.0)),
            unit: Some("years".into()),
        },
        InputField {
            name: "sibsp".into(),
            label: Some("Siblings / spouses aboard".into()),
            kind: InputKind::Integer,
            required: true,
            nullable: false,
            min: Some(0.0),
            max: Some(20.0),
            options: vec![],
            default: Some(Json::from(0)),
            unit: None,
        },
        InputField {
            name: "parch".into(),
            label: Some("Parents / children aboard".into()),
            kind: InputKind::Integer,
            required: true,
            nullable: false,
            min: Some(0.0),
            max: Some(20.0),
            options: vec![],
            default: Some(Json::from(0)),
            unit: None,
        },
        InputField {
            name: "fare".into(),
            label: Some("Fare".into()),
            kind: InputKind::Float,
            required: false,
            nullable: true,
            min: Some(0.0),
            max: Some(1000.0),
            options: vec![],
            default: Some(Json::from(32.0)),
            unit: None,
        },
        InputField {
            name: "embarked".into(),
            label: Some("Embarkation port".into()),
            kind: InputKind::Categorical,
            required: false,
            nullable: false,
            min: None,
            max: None,
            options: vec!["C".into(), "Q".into(), "S".into()],
            default: Some(Json::from("S")),
            unit: None,
        },
    ];

    let mut features = Vec::new();
    for (index, name) in feature_names.iter().enumerate() {
        let transform = match name.as_str() {
            "Pclass" => FeatureTransform {
                name: name.clone(),
                source: "pclass".into(),
                fill: None,
                encoding: Encoding::Identity,
                scale: scale_at(means, scales, index)?,
            },
            "Age" => FeatureTransform {
                name: name.clone(),
                source: "age".into(),
                fill: Some(FillRule {
                    when: FillWhen::Missing,
                    value: Json::from(age_median),
                }),
                encoding: Encoding::Identity,
                scale: scale_at(means, scales, index)?,
            },
            "SibSp" => FeatureTransform {
                name: name.clone(),
                source: "sibsp".into(),
                fill: None,
                encoding: Encoding::Identity,
                scale: scale_at(means, scales, index)?,
            },
            "Parch" => FeatureTransform {
                name: name.clone(),
                source: "parch".into(),
                fill: None,
                encoding: Encoding::Identity,
                scale: scale_at(means, scales, index)?,
            },
            "Fare" => FeatureTransform {
                name: name.clone(),
                source: "fare".into(),
                fill: Some(FillRule {
                    when: FillWhen::Missing,
                    value: Json::from(fare_median),
                }),
                encoding: Encoding::Identity,
                scale: scale_at(means, scales, index)?,
            },
            "Sex_male" => FeatureTransform {
                name: name.clone(),
                source: "sex".into(),
                fill: None,
                encoding: Encoding::OneHot {
                    category: "male".into(),
                },
                scale: scale_at(means, scales, index)?,
            },
            "Embarked_Q" => FeatureTransform {
                name: name.clone(),
                source: "embarked".into(),
                fill: Some(FillRule {
                    when: FillWhen::Missing,
                    value: Json::from(embarked_fill.clone()),
                }),
                encoding: Encoding::OneHot {
                    category: "Q".into(),
                },
                scale: scale_at(means, scales, index)?,
            },
            "Embarked_S" => FeatureTransform {
                name: name.clone(),
                source: "embarked".into(),
                fill: Some(FillRule {
                    when: FillWhen::Missing,
                    value: Json::from(embarked_fill.clone()),
                }),
                encoding: Encoding::OneHot {
                    category: "S".into(),
                },
                scale: scale_at(means, scales, index)?,
            },
            other => bail!("unknown legacy Titanic feature '{other}'"),
        };
        features.push(transform);
    }

    let csv = CsvRef {
        file: "titanic.csv".into(),
        column_map: [
            ("survived", "Survived"),
            ("pclass", "pclass"),
            ("sex", "sex"),
            ("age", "age"),
            ("sibsp", "sibsp"),
            ("parch", "parch"),
            ("fare", "fare"),
            ("embarked", "embarked"),
        ]
        .into_iter()
        .map(|(from, to): (&str, &str)| (from.to_string(), to.to_string()))
        .collect(),
        target_column: Some("Survived".into()),
    };

    let class_labels = ClassLabels {
        map: [
            ("0".to_string(), "Did not survive".to_string()),
            ("1".to_string(), "Survived".to_string()),
        ]
        .into_iter()
        .collect(),
        positive: Some("Survived".into()),
        negative: Some("Did not survive".into()),
    };

    Ok((inputs, features, csv, class_labels))
}

fn diabetes_contract(
    feature_names: &[String],
    means: &[f64],
    scales: &[f64],
    imputer_columns: &[String],
    imputer_medians: &[f64],
) -> Result<(Vec<InputField>, Vec<FeatureTransform>, CsvRef, ClassLabels)> {
    let spec: &[(&str, &str, &str)] = &[
        ("Pregnancies", "pregnancies", "Number of pregnancies"),
        ("Glucose", "glucose", "Plasma glucose concentration"),
        (
            "BloodPressure",
            "blood_pressure",
            "Diastolic blood pressure",
        ),
        (
            "SkinThickness",
            "skin_thickness",
            "Triceps skin fold thickness",
        ),
        ("Insulin", "insulin", "2-hour serum insulin"),
        ("BMI", "bmi", "Body mass index"),
        (
            "DiabetesPedigreeFunction",
            "diabetes_pedigree",
            "Diabetes pedigree function",
        ),
        ("Age", "age", "Age"),
    ];

    let mut inputs = Vec::new();
    for (_column, input_name, label) in spec {
        inputs.push(InputField {
            name: input_name.to_string(),
            label: Some(label.to_string()),
            kind: InputKind::Float,
            required: true,
            nullable: false,
            min: Some(0.0),
            max: Some(1000.0),
            options: vec![],
            default: None,
            unit: None,
        });
    }

    let mut features = Vec::new();
    for (index, name) in feature_names.iter().enumerate() {
        let (_, input_name, _) = spec
            .iter()
            .find(|(column, _, _)| column == name)
            .with_context(|| format!("unknown legacy Diabetes feature '{}'", name))?;
        let fill = median_for(imputer_columns, imputer_medians, name).map(|median| FillRule {
            when: FillWhen::MissingOrZero,
            value: Json::from(median),
        });
        features.push(FeatureTransform {
            name: name.clone(),
            source: input_name.to_string(),
            fill,
            encoding: Encoding::Identity,
            scale: scale_at(means, scales, index)?,
        });
    }

    let csv = CsvRef {
        file: "diabetes.csv".into(),
        column_map: [
            ("Pregnancies", "pregnancies"),
            ("Glucose", "glucose"),
            ("BloodPressure", "blood_pressure"),
            ("SkinThickness", "skin_thickness"),
            ("Insulin", "insulin"),
            ("BMI", "bmi"),
            ("DiabetesPedigreeFunction", "diabetes_pedigree"),
            ("Age", "age"),
            ("Outcome", "Outcome"),
        ]
        .into_iter()
        .map(|(from, to): (&str, &str)| (from.to_string(), to.to_string()))
        .collect(),
        target_column: Some("Outcome".into()),
    };

    let class_labels = ClassLabels {
        map: [
            ("0".to_string(), "No diabetes".to_string()),
            ("1".to_string(), "Diabetes".to_string()),
        ]
        .into_iter()
        .collect(),
        positive: Some("Diabetes".into()),
        negative: Some("No diabetes".into()),
    };

    Ok((inputs, features, csv, class_labels))
}

fn scale_at(
    means: &[f64],
    scales: &[f64],
    index: usize,
) -> Result<Option<crate::manifest::ScaleParams>> {
    match (means.get(index), scales.get(index)) {
        (Some(mean), Some(std)) if *std > 0.0 && std.is_finite() => {
            Ok(Some(crate::manifest::ScaleParams {
                mean: *mean,
                std: *std,
            }))
        }
        // A non-positive or non-finite std is rejected, not silently
        // dropped: v1 manifests refuse it in validation (manifest.rs),
        // so silently skipping standardization here would make a
        // malformed legacy file produce wrong predictions instead of
        // an honest error. The length cross-check below reports the
        // misalignment; this arm keeps the two policies consistent.
        (Some(_), Some(std)) if !std.is_finite() || *std <= 0.0 => {
            bail!("legacy metadata declares a non-positive or non-finite std at index {index}")
        }
        _ => Ok(None),
    }
}

/// Read an array of numbers, failing on any non-numeric entry. Wrong-typed
/// entries must be an error, not silently dropped: `filter_map(as_f64)`
/// would shrink the array and silently realign the remaining values with
/// the wrong features (misaligned standardization → wrong predictions).
fn number_array(document: &Json, path: &[&str]) -> Result<Vec<f64>> {
    let values = document
        .pointer(&format!("/{}", path.join("/")))
        .and_then(Json::as_array)
        .with_context(|| format!("legacy metadata is missing {}", path.join(".")))?;
    values
        .iter()
        .map(|value| {
            value.as_f64().with_context(|| {
                format!(
                    "legacy metadata {} contains a non-numeric entry",
                    path.join(".")
                )
            })
        })
        .collect()
}

/// Read an array of strings, failing on any non-string entry (same
/// alignment rationale as `number_array`).
fn string_array(document: &Json, path: &[&str]) -> Result<Vec<String>> {
    let values = document
        .pointer(&format!("/{}", path.join("/")))
        .and_then(Json::as_array)
        .with_context(|| format!("legacy metadata is missing {}", path.join(".")))?;
    values
        .iter()
        .map(|value| {
            value.as_str().map(str::to_string).with_context(|| {
                format!(
                    "legacy metadata {} contains a non-string entry",
                    path.join(".")
                )
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn legacy_titanic() -> Json {
        json!({
            "model_name": "Titanic Survival Predictor",
            "model_version": "1.0.0",
            "feature_names": ["Pclass", "Age", "SibSp", "Parch", "Fare", "Sex_male", "Embarked_Q", "Embarked_S"],
            "target_name": "Survived",
            "metrics": {"accuracy": 0.8},
            "training_date": "2026-11-27T21:03:16Z",
            "dataset_info": {"name": "Titanic", "source": "seaborn", "samples": 891, "features": 8, "target": "Survived", "description": "x"},
            "scaler": {"mean": [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0], "scale": [1.0, 2.0, 1.0, 1.0, 10.0, 0.5, 0.5, 0.5]},
            "imputer": {"columns": ["Age", "Fare"], "medians": [28.5, 14.4542]},
            "preprocessing": {"embarked_fill": "S"},
            "model_config": {"algorithm": "RandomForestClassifier"}
        })
    }

    #[test]
    fn adapts_legacy_titanic_metadata() {
        let manifest =
            manifest_from_legacy("titanic", &legacy_titanic()).expect("legacy titanic adapts");
        assert_eq!(manifest.id, "titanic");
        assert_eq!(manifest.task, TaskKind::BinaryClassification);
        assert_eq!(manifest.inputs.len(), 7);
        assert_eq!(manifest.features.len(), 8);
        assert_eq!(manifest.runtime_tensor_width(), Some(8));
        assert_eq!(
            manifest.dataset_csv().map(|csv| csv.file.as_str()),
            Some("titanic.csv")
        );
        // Age fill survives.
        let age = manifest.features.iter().find(|f| f.name == "Age").unwrap();
        assert!(age.fill.is_some());
    }

    #[test]
    fn adapts_legacy_diabetes_metadata() {
        let document = json!({
            "model_name": "Diabetes Classification Experiment",
            "feature_names": ["Glucose", "BMI"],
            "target_name": "Outcome",
            "metrics": {"accuracy": 0.7},
            "dataset_info": {"name": "Pima", "samples": 768},
            "scaler": {"mean": [120.0, 32.0], "scale": [30.0, 7.0]},
            "imputer": {"columns": ["Glucose"], "medians": [117.0]},
            "disclaimer": "educational only"
        });
        let manifest = manifest_from_legacy("diabetes", &document).expect("legacy diabetes adapts");
        let glucose = manifest
            .features
            .iter()
            .find(|f| f.name == "Glucose")
            .unwrap();
        let FillRule { when, value } = glucose.fill.as_ref().expect("glucose fill");
        assert_eq!(*when, FillWhen::MissingOrZero);
        assert_eq!(value.as_f64(), Some(117.0));
        assert_eq!(manifest.disclaimer.as_deref(), Some("educational only"));
    }

    #[test]
    fn rejects_unknown_legacy_project() {
        let error = manifest_from_legacy("mystery", &legacy_titanic())
            .unwrap_err()
            .to_string();
        assert!(error.contains("no known preprocessing contract"), "{error}");
    }

    #[test]
    fn rejects_inconsistent_scaler() {
        let mut document = legacy_titanic();
        document["scaler"]["mean"] = json!([1.0, 2.0]);
        assert!(manifest_from_legacy("titanic", &document).is_err());
    }

    #[test]
    fn rejects_non_numeric_scaler_entries() {
        // Regression: `filter_map(as_f64)` used to silently drop "x",
        // shrinking the array and silently realigning the remaining
        // means/scales with the wrong features.
        let mut document = legacy_titanic();
        document["scaler"]["mean"] = json!(["x", 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0]);
        let error = manifest_from_legacy("titanic", &document)
            .unwrap_err()
            .to_string();
        assert!(error.contains("non-numeric"), "{error}");
    }

    #[test]
    fn rejects_non_string_feature_names() {
        let mut document = legacy_titanic();
        document["feature_names"] = json!([
            1,
            "Age",
            "SibSp",
            "Parch",
            "Fare",
            "Sex_male",
            "Embarked_Q",
            "Embarked_S"
        ]);
        let error = manifest_from_legacy("titanic", &document)
            .unwrap_err()
            .to_string();
        assert!(error.contains("non-string"), "{error}");
    }

    #[test]
    fn rejects_non_positive_std() {
        // Regression: a zero std used to be silently skipped (dropping
        // standardization) while v1 manifests reject it; the policies
        // must agree and fail closed.
        let mut document = legacy_titanic();
        document["scaler"]["scale"] = json!([1.0, 0.0, 1.0, 1.0, 10.0, 0.5, 0.5, 0.5]);
        let error = manifest_from_legacy("titanic", &document)
            .unwrap_err()
            .to_string();
        assert!(error.contains("non-positive"), "{error}");
    }
}
