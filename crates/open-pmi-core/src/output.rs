//! # Execution Kernel — output interpretation
//!
//! Converts raw float tensors produced by a model into a typed
//! [`Prediction`]. Tensors are passed as `(shape, data)` pairs so this
//! module stays independent of any inference backend and is trivially
//! unit-testable.
//!
//! The output spec drives interpretation; a conservative heuristic scan
//! (mirroring the original Polar engine) locates the probability tensor
//! because ONNX graphs from different trainers name outputs differently.

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::manifest::{Manifest, OutputSpec};

/// One raw tensor: row-major data plus its shape.
#[derive(Debug, Clone, PartialEq)]
pub struct RawTensor {
    pub shape: Vec<i64>,
    pub data: Vec<f32>,
}

impl RawTensor {
    pub fn row_count(&self) -> usize {
        match self.shape.as_slice() {
            [count, ..] if *count > 0 => *count as usize,
            [count] if *count > 0 => *count as usize,
            _ if self.shape.is_empty() => 1,
            _ => 0,
        }
    }

    pub fn column_count(&self) -> usize {
        match self.shape.as_slice() {
            [_, columns] if *columns > 0 => *columns as usize,
            [columns] if *columns > 0 => 1,
            _ => 0,
        }
    }
}

/// A single model prediction after interpretation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub struct Prediction {
    /// Predicted class index (classification tasks).
    pub predicted_class: Option<i64>,
    /// Human label of the predicted class when the manifest defines one.
    pub predicted_label: Option<String>,
    /// Per-class probabilities ordered by class index (classification).
    pub probabilities: Option<Vec<f32>>,
    /// Probability of the positive class (binary tasks).
    pub positive_probability: Option<f32>,
    /// Scalar output (regression tasks).
    pub value: Option<f32>,
    /// Confidence in [0, 1]: max class probability, or |value| clamp.
    pub confidence: f32,
}

/// Interpret outputs for a batch of rows using the manifest spec.
/// `tensors` are the raw model outputs; every row of the batch is
/// interpreted and returned in order.
pub fn interpret_batch(manifest: &Manifest, tensors: &[RawTensor]) -> Result<Vec<Prediction>> {
    let rows = tensors
        .iter()
        .map(RawTensor::row_count)
        .max()
        .unwrap_or(0)
        .max(1);
    let mut predictions = Vec::with_capacity(rows);
    for row in 0..rows {
        predictions.push(interpret_row(manifest, tensors, row)?);
    }
    Ok(predictions)
}

/// Interpret one row of a batch (row index 0 for single inference).
pub fn interpret_row(manifest: &Manifest, tensors: &[RawTensor], row: usize) -> Result<Prediction> {
    match &manifest.outputs {
        OutputSpec::BinaryProbability {
            positive_index,
            threshold,
        } => {
            let probabilities = probability_row(tensors, row, 2)
                .context("model produced no usable probability distribution")?;
            let positive = probabilities
                .get(*positive_index)
                .copied()
                .context("probability tensor is narrower than the positive class index")?;
            let predicted = if positive >= *threshold as f32 { 1 } else { 0 };
            Ok(Prediction {
                predicted_class: Some(predicted),
                predicted_label: Some(
                    binary_label(manifest, predicted).to_string(),
                ),
                probabilities: Some(probabilities),
                positive_probability: Some(positive),
                value: None,
                confidence: positive.max(1.0 - positive).clamp(0.0, 1.0),
            })
        }
        OutputSpec::ClassScores { class_count } => {
            let probabilities =
                probability_row(tensors, row, *class_count).context(
                    "model produced no usable class score distribution",
                )?;
            let (best_index, best) = probabilities
                .iter()
                .enumerate()
                .fold((0usize, 0.0f32), |(best_i, best_v), (i, v)| {
                    if *v > best_v {
                        (i, *v)
                    } else {
                        (best_i, best_v)
                    }
                });
            Ok(Prediction {
                predicted_class: Some(best_index as i64),
                predicted_label: class_label(manifest, best_index as i64).map(str::to_string),
                probabilities: Some(probabilities),
                positive_probability: None,
                value: None,
                confidence: best.clamp(0.0, 1.0),
            })
        }
        OutputSpec::Regression {} => {
            let value = scalar_row(tensors, row).context("model produced no scalar output")?;
            Ok(Prediction {
                predicted_class: None,
                predicted_label: None,
                probabilities: None,
                positive_probability: None,
                value: Some(value),
                confidence: value.abs().clamp(0.0, 1.0),
            })
        }
    }
}

/// Locate the probability row for `row`, expecting `classes` columns.
fn probability_row(tensors: &[RawTensor], row: usize, classes: usize) -> Result<Vec<f32>> {
    // Prefer well-formed [N, classes] float tensors whose rows sum to ~1.
    for tensor in tensors {
        let columns = tensor.column_count();
        if tensor.data.iter().all(|v| v.is_finite())
            && (columns == classes || columns >= 2 && classes == 2 && columns == 2)
        {
            if columns == classes {
                let row_values = take_row(tensor, row, columns);
                if let Some(values) = row_values {
                    let sum: f32 = values.iter().sum();
                    let in_range = values
                        .iter()
                        .all(|v| *v >= -0.001 && *v <= 1.001);
                    if in_range && (sum - 1.0).abs() < 0.05 {
                        return Ok(values
                            .into_iter()
                            .map(|v| v.clamp(0.0, 1.0))
                            .collect());
                    }
                }
            }
        }
    }
    // Fallback: binary models exported with a single sigmoid output.
    if classes == 2 {
        for tensor in tensors {
            let columns = tensor.column_count();
            if columns == 1 && tensor.data.iter().all(|v| v.is_finite()) {
                let row_values = take_row(tensor, row, 1);
                if let Some(values) = row_values {
                    let p = values[0];
                    if (-0.001..=1.001).contains(&p) {
                        let p = p.clamp(0.0, 1.0);
                        return Ok(vec![1.0 - p, p]);
                    }
                }
            }
        }
    }
    bail!("no tensor matched a {}-class probability layout", classes)
}

fn scalar_row(tensors: &[RawTensor], row: usize) -> Result<f32> {
    for tensor in tensors {
        let columns = tensor.column_count();
        if columns == 1 && !tensor.data.is_empty() {
            if let Some(values) = take_row(tensor, row, 1) {
                let value = values[0];
                if value.is_finite() {
                    return Ok(value);
                }
            }
        }
    }
    if let Some(first) = tensors.first() {
        if let Some(value) = first.data.first() {
            if value.is_finite() {
                return Ok(*value);
            }
        }
    }
    bail!("no scalar tensor was produced")
}

fn take_row(tensor: &RawTensor, row: usize, columns: usize) -> Option<Vec<f32>> {
    if columns == 0 {
        return None;
    }
    let start = row * columns;
    let end = start + columns;
    if end <= tensor.data.len() {
        Some(tensor.data[start..end].to_vec())
    } else if columns == 1 && row < tensor.data.len() {
        Some(vec![tensor.data[row]])
    } else {
        None
    }
}

fn binary_label(manifest: &Manifest, predicted: i64) -> &str {
    if predicted == 1 {
        manifest
            .class_labels
            .positive
            .as_deref()
            .unwrap_or("positive")
    } else {
        manifest
            .class_labels
            .negative
            .as_deref()
            .unwrap_or("negative")
    }
}

fn class_label(manifest: &Manifest, class: i64) -> Option<&str> {
    manifest
        .class_labels
        .map
        .get(&class.to_string())
        .map(String::as_str)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::tests::minimal_manifest;

    fn rf_style_output(rows: usize) -> RawTensor {
        // skl2onnx zipmap=False output: [rows, 2] probabilities.
        let mut data = Vec::new();
        for row in 0..rows {
            data.push(1.0 - row as f32 * 0.25);
            data.push(row as f32 * 0.25);
        }
        RawTensor {
            shape: vec![rows as i64, 2],
            data,
        }
    }

    #[test]
    fn interprets_binary_probability_rows() {
        let manifest = minimal_manifest();
        let tensor = rf_style_output(3);
        let predictions = interpret_batch(&manifest, &[tensor]).expect("batch");
        assert_eq!(predictions.len(), 3);
        assert_eq!(predictions[0].predicted_class, Some(0));
        assert!(predictions[0].positive_probability.unwrap() < 0.001);
        assert_eq!(predictions[2].predicted_class, Some(1));
        assert!((predictions[2].positive_probability.unwrap() - 0.5).abs() < 1e-6);
    }

    #[test]
    fn interprets_single_sigmoid_output() {
        let manifest = minimal_manifest();
        let tensor = RawTensor {
            shape: vec![1, 1],
            data: vec![0.82],
        };
        let prediction = interpret_row(&manifest, &[tensor], 0).expect("row");
        let probabilities = prediction.probabilities.expect("probabilities");
        assert!((probabilities[1] - 0.82).abs() < 1e-6);
        assert_eq!(prediction.predicted_class, Some(1));
    }

    #[test]
    fn interprets_class_scores() {
        let mut manifest = minimal_manifest();
        manifest.task = crate::manifest::TaskKind::MulticlassClassification;
        manifest.outputs = OutputSpec::ClassScores { class_count: 3 };
        manifest
            .class_labels
            .map
            .insert("2".to_string(), "virginica".to_string());
        let tensor = RawTensor {
            shape: vec![1, 3],
            data: vec![0.1, 0.2, 0.7],
        };
        let prediction = interpret_row(&manifest, &[tensor], 0).expect("row");
        assert_eq!(prediction.predicted_class, Some(2));
        assert_eq!(prediction.predicted_label.as_deref(), Some("virginica"));
        assert_eq!(prediction.confidence, 0.7);
    }

    #[test]
    fn interprets_regression_scalar() {
        let mut manifest = minimal_manifest();
        manifest.task = crate::manifest::TaskKind::Regression;
        manifest.outputs = OutputSpec::Regression {};
        let tensor = RawTensor {
            shape: vec![1, 1],
            data: vec![42.5],
        };
        let prediction = interpret_row(&manifest, &[tensor], 0).expect("row");
        assert_eq!(prediction.value, Some(42.5));
    }

    #[test]
    fn rejects_garbage_tensors() {
        let manifest = minimal_manifest();
        let tensor = RawTensor {
            shape: vec![1, 2],
            data: vec![7.0, -13.0], // not probabilities
        };
        assert!(interpret_row(&manifest, &[tensor], 0).is_err());
    }

    #[test]
    fn clamps_tiny_numeric_noise() {
        let manifest = minimal_manifest();
        let tensor = RawTensor {
            shape: vec![1, 2],
            data: vec![0.9999, 0.0001],
        };
        let prediction = interpret_row(&manifest, &[tensor], 0).expect("row");
        assert_eq!(prediction.predicted_class, Some(0));
    }
}
