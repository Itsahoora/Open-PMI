//! # Dataset Observatory — CSV loading and evaluation math
//!
//! Loads the bundled training datasets according to a manifest's
//! `dataset.csv` reference (file, column renames, target column) and
//! computes classification summaries from real model outputs. No metric
//! in this module is ever synthesized: everything derives from actual
//! per-row predictions.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value as Json};

use crate::manifest::{InputField, InputKind, Manifest};

/// One evaluation row: raw inputs plus the ground-truth target.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalRow {
    /// Raw input values keyed by manifest input name.
    pub inputs: Json,
    /// Ground truth target parsed as float, when the dataset provides it.
    pub target: Option<f64>,
}

/// The rows of a dataset that match a manifest's input schema.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalDataset {
    pub file: String,
    pub rows: Vec<EvalRow>,
    /// Columns of the source CSV (after renaming), in file order.
    pub columns: Vec<String>,
    /// Columns used as inputs / target.
    pub input_columns: Vec<String>,
    pub target_column: Option<String>,
    pub skipped_rows: usize,
}

/// Load a dataset for a manifest from `data_dir`.
pub fn load_dataset(data_dir: &Path, manifest: &Manifest) -> Result<EvalDataset> {
    let csv_ref = manifest
        .dataset_csv()
        .context("this model does not reference an evaluation dataset")?;
    // The dataset file name comes from an (imported) manifest, so it gets
    // the same traversal protection as artifact paths: `join` would let
    // `../..` or an absolute path read any file the process can open.
    let path: PathBuf = crate::artifact::safe_join(data_dir, &csv_ref.file).with_context(|| {
        format!(
            "dataset file '{}' is not a legal relative path",
            csv_ref.file
        )
    })?;
    if !path.is_file() {
        bail!(
            "dataset {} is not available in {}",
            csv_ref.file,
            data_dir.display()
        );
    }

    let mut reader = csv::ReaderBuilder::new()
        .flexible(true)
        .from_path(&path)
        .with_context(|| format!("could not open {}", path.display()))?;

    let headers = reader
        .headers()
        .with_context(|| format!("could not read headers of {}", path.display()))?
        .clone();

    // Rename columns per the manifest's map (case-sensitive as written by
    // the training pipeline, then case-insensitive as a fallback).
    let mut canonical: Vec<String> = Vec::with_capacity(headers.len());
    for header in headers.iter() {
        let renamed = csv_ref
            .column_map
            .get(header)
            .cloned()
            .or_else(|| {
                csv_ref
                    .column_map
                    .iter()
                    .find(|(from, _)| from.eq_ignore_ascii_case(header))
                    .map(|(_, to)| to.clone())
            })
            .unwrap_or_else(|| header.to_string());
        canonical.push(renamed);
    }

    let input_names: Vec<&str> = manifest.inputs.iter().map(|i| i.name.as_str()).collect();
    let target_column = csv_ref.target_column.clone();

    let mut rows = Vec::new();
    let mut skipped = 0usize;
    for record in reader.records() {
        let record = match record {
            Ok(record) => record,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        let mut object = Map::new();
        let mut target = None;
        let mut ok = true;
        for (index, value) in record.iter().enumerate() {
            let column = canonical.get(index).map(String::as_str).unwrap_or_default();
            if let Some(target_name) = target_column.as_deref() {
                if column.eq_ignore_ascii_case(target_name) {
                    target = parse_cell(value);
                    continue;
                }
            }
            let is_input = input_names
                .iter()
                .any(|name| name.eq_ignore_ascii_case(column));
            if !is_input {
                continue;
            }
            let field = manifest
                .inputs
                .iter()
                .find(|input| input.name.eq_ignore_ascii_case(column))
                .expect("checked above");
            match coerce_cell(field, value) {
                Some(json_value) => {
                    object.insert(field.name.clone(), json_value);
                }
                None => {
                    ok = false;
                }
            }
        }
        if !ok {
            skipped += 1;
            continue;
        }
        // Every required input must be present.
        let missing_required = manifest
            .inputs
            .iter()
            .any(|field| field.required && !object.contains_key(&field.name));
        if missing_required {
            skipped += 1;
            continue;
        }
        rows.push(EvalRow {
            inputs: Json::Object(object),
            target,
        });
    }

    Ok(EvalDataset {
        file: csv_ref.file.clone(),
        rows,
        columns: canonical,
        input_columns: manifest.inputs.iter().map(|f| f.name.clone()).collect(),
        target_column,
        skipped_rows: skipped,
    })
}

fn parse_cell(value: &str) -> Option<f64> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    trimmed.parse::<f64>().ok()
}

fn coerce_cell(field: &InputField, value: &str) -> Option<Json> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Some(Json::Null);
    }
    match field.kind {
        InputKind::Integer | InputKind::Float => trimmed.parse::<f64>().ok().map(|number| {
            if field.kind == InputKind::Integer {
                Json::from(number as i64)
            } else {
                Json::from(number)
            }
        }),
        InputKind::Categorical => Some(Json::from(trimmed.to_lowercase())),
    }
}

/// Per-row inference outcome paired with ground truth.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScoredRow {
    pub probability: Option<f32>,
    pub prediction: Option<i64>,
    pub target: Option<f64>,
}

/// Classification summary computed from actual scored rows.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct ClassificationSummary {
    pub rows: usize,
    pub labeled_rows: usize,
    pub accuracy: Option<f64>,
    pub precision: Option<f64>,
    pub recall: Option<f64>,
    pub f1: Option<f64>,
    pub confusion_matrix: Option<Vec<Vec<usize>>>,
    pub roc_points: Vec<[f64; 2]>,
    pub roc_auc: Option<f64>,
    pub prediction_distribution: BTreeMap<String, usize>,
}

/// Compute binary classification metrics over scored rows. Rows without a
/// target contribute to the distribution but not to the labeled metrics.
pub fn summarize_binary(rows: &[ScoredRow]) -> ClassificationSummary {
    let mut tp = 0usize;
    let mut fp = 0usize;
    let mut tn = 0usize;
    let mut fn_ = 0usize;
    let mut labeled = 0usize;
    let mut distribution = BTreeMap::new();

    let mut probability_pairs: Vec<(f64, bool)> = Vec::new();
    for row in rows {
        if let Some(prediction) = row.prediction {
            *distribution.entry(prediction.to_string()).or_insert(0) += 1;
        }
        let (Some(probability), Some(target)) = (row.probability, row.target) else {
            continue;
        };
        let target_positive = target >= 0.5;
        let predicted_positive = probability >= 0.5;
        labeled += 1;
        match (predicted_positive, target_positive) {
            (true, true) => tp += 1,
            (true, false) => fp += 1,
            (false, true) => fn_ += 1,
            (false, false) => tn += 1,
        }
        probability_pairs.push((probability as f64, target_positive));
    }

    let confusion = if labeled > 0 {
        Some(vec![vec![tn, fp], vec![fn_, tp]])
    } else {
        None
    };
    let accuracy = if labeled > 0 {
        Some((tp + tn) as f64 / labeled as f64)
    } else {
        None
    };
    let precision = if tp + fp > 0 {
        Some(tp as f64 / (tp + fp) as f64)
    } else {
        None
    };
    let recall = if tp + fn_ > 0 {
        Some(tp as f64 / (tp + fn_) as f64)
    } else {
        None
    };
    let f1 = match (precision, recall) {
        (Some(p), Some(r)) if p + r > 0.0 => Some(2.0 * p * r / (p + r)),
        _ => None,
    };

    let (roc_points, roc_auc) = roc_curve(&probability_pairs);

    ClassificationSummary {
        rows: rows.len(),
        labeled_rows: labeled,
        accuracy,
        precision,
        recall,
        f1,
        confusion_matrix: confusion,
        roc_points,
        roc_auc,
        prediction_distribution: distribution,
    }
}

/// ROC curve (false-positive rate, true-positive rate) and AUC using the
/// trapezoidal rule over thresholds at every observed probability.
pub fn roc_curve(pairs: &[(f64, bool)]) -> (Vec<[f64; 2]>, Option<f64>) {
    if pairs.iter().filter(|(_, positive)| *positive).count() == 0
        || pairs.iter().filter(|(_, positive)| !*positive).count() == 0
    {
        return (Vec::new(), None);
    }
    let mut sorted = pairs.to_vec();
    sorted.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

    let positives = sorted.iter().filter(|(_, p)| *p).count() as f64;
    let negatives = sorted.iter().filter(|(_, p)| !*p).count() as f64;

    let mut points = vec![[0.0, 0.0]];
    let mut tp = 0.0f64;
    let mut fp = 0.0f64;
    for (probability, positive) in &sorted {
        if *positive {
            tp += 1.0;
        } else {
            fp += 1.0;
        }
        points.push([fp / negatives, tp / positives]);
        let _ = probability;
    }
    points.push([1.0, 1.0]);

    let mut auc = 0.0f64;
    for window in points.windows(2) {
        let (x1, y1) = (window[0][0], window[0][1]);
        let (x2, y2) = (window[1][0], window[1][1]);
        auc += (x2 - x1) * (y1 + y2) / 2.0;
    }
    (points, Some(auc))
}

/// Convenience: single-row JSON view used by the frontend.
pub fn scored_row_json(row: &ScoredRow) -> Json {
    json!({
        "probability": row.probability,
        "prediction": row.prediction,
        "target": row.target,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scored(rows: &[(f64, Option<f64>)]) -> Vec<ScoredRow> {
        rows.iter()
            .map(|(p, t)| ScoredRow {
                probability: Some(*p as f32),
                prediction: Some(if *p >= 0.5 { 1 } else { 0 }),
                target: *t,
            })
            .collect()
    }

    #[test]
    fn perfect_classifier_scores_one_auc() {
        let rows = scored(&[
            (0.9, Some(1.0)),
            (0.8, Some(1.0)),
            (0.2, Some(0.0)),
            (0.1, Some(0.0)),
        ]);
        let summary = summarize_binary(&rows);
        assert_eq!(summary.accuracy, Some(1.0));
        assert_eq!(summary.roc_auc, Some(1.0));
        assert_eq!(summary.confusion_matrix, Some(vec![vec![2, 0], vec![0, 2]]));
    }

    #[test]
    fn counts_half_correct_predictions() {
        let rows = scored(&[
            (0.9, Some(1.0)),
            (0.8, Some(0.0)),
            (0.2, Some(1.0)),
            (0.1, Some(0.0)),
        ]);
        let summary = summarize_binary(&rows);
        assert_eq!(summary.accuracy, Some(0.5));
        let matrix = summary.confusion_matrix.unwrap();
        assert_eq!(matrix[0][0], 1); // tn
        assert_eq!(matrix[0][1], 1); // fp
        assert_eq!(matrix[1][0], 1); // fn
        assert_eq!(matrix[1][1], 1); // tp
                                     // AUC = P(positive ranked above negative) = 3/4 for this ranking
                                     // (0.9>0.8, 0.9>0.1, 0.2>0.1).
        assert!((summary.roc_auc.unwrap() - 0.75).abs() < 1e-9);
    }

    #[test]
    fn unlabeled_rows_do_not_break_metrics() {
        let rows = vec![
            ScoredRow {
                probability: Some(0.9),
                prediction: Some(1),
                target: None,
            },
            ScoredRow {
                probability: Some(0.4),
                prediction: Some(0),
                target: Some(0.0),
            },
        ];
        let summary = summarize_binary(&rows);
        assert_eq!(summary.rows, 2);
        assert_eq!(summary.labeled_rows, 1);
        assert_eq!(summary.accuracy, Some(1.0));
        assert!(summary.roc_auc.is_none() || summary.roc_auc.unwrap() <= 1.0);
    }

    #[test]
    fn one_class_only_has_no_auc() {
        let rows = scored(&[(0.9, Some(1.0)), (0.8, Some(1.0))]);
        let summary = summarize_binary(&rows);
        assert!(summary.roc_auc.is_none());
        assert!(summary.roc_points.is_empty());
    }

    #[test]
    fn roc_curve_is_monotonic() {
        let pairs = vec![
            (0.1, false),
            (0.4, true),
            (0.35, false),
            (0.8, true),
            (0.6, false),
            (0.95, true),
        ];
        let (points, auc) = roc_curve(&pairs);
        for window in points.windows(2) {
            assert!(window[1][0] >= window[0][0] - 1e-12);
        }
        let auc = auc.expect("auc");
        assert!(auc > 0.5 && auc <= 1.0, "{auc}");
    }

    #[test]
    fn loads_titanic_csv_against_legacy_manifest() {
        let repo_data = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../data")
            .canonicalize()
            .expect("repo data dir");
        let document = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../src-tauri/models/titanic/metadata.json"),
        )
        .expect("legacy titanic metadata");
        let value: Json = serde_json::from_str(&document).expect("legacy json");
        let manifest =
            crate::legacy::manifest_from_legacy("titanic", &value).expect("adapt legacy manifest");
        if repo_data.join("titanic.csv").is_file() {
            let dataset = load_dataset(&repo_data, &manifest).expect("load");
            assert!(dataset.rows.len() > 800, "{}", dataset.rows.len());
            assert!(dataset.rows[0].target.is_some());
            assert!(dataset.skipped_rows < dataset.rows.len());
            let inputs = dataset.rows[0].inputs.as_object().expect("inputs object");
            assert!(inputs.contains_key("sex"));
            assert!(inputs.contains_key("pclass"));
        } else {
            eprintln!("titanic.csv not present; skipping integration assertion");
        }
    }
}

#[cfg(test)]
mod traversal_tests {
    use super::*;
    use crate::manifest::tests::minimal_manifest;

    #[test]
    fn load_dataset_refuses_traversal_in_csv_file() {
        // Regression: `data_dir.join(csv.file)` let an imported manifest
        // read any file the process can open (`../../../etc/passwd`,
        // absolute paths). The file name must now pass the same
        // traversal guard as artifact paths.
        for file in [
            "../secret.csv",
            "/etc/passwd",
            "..\\..\\secret.csv",
            "a/../../b.csv",
        ] {
            let mut manifest = minimal_manifest();
            manifest.dataset = Some(crate::manifest::DatasetRef {
                id: "demo".into(),
                name: "Demo".into(),
                source: String::new(),
                samples: None,
                target: None,
                description: None,
                csv: Some(crate::manifest::CsvRef {
                    file: file.into(),
                    column_map: Default::default(),
                    target_column: None,
                }),
            });
            let result = load_dataset(std::path::Path::new("/tmp"), &manifest);
            assert!(
                result.is_err(),
                "load_dataset accepted a traversal dataset path: {file}"
            );
            let error = result.unwrap_err().to_string();
            assert!(
                error.contains("not a legal relative path"),
                "wrong error for {file}: {error}"
            );
        }
    }
}
