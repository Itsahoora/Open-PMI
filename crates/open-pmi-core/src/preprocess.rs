//! # Execution Kernel — preprocessing
//!
//! Turns raw user input (a JSON object keyed by [`InputField::name`]) into
//! the model's f32 feature vector, strictly following the manifest:
//!
//! 1. validate every declared input (presence, kind, range, options),
//! 2. apply fill rules (`missing` / `missing_or_zero`),
//! 3. encode (`identity` / `one_hot`),
//! 4. standardize with the stored `scale` parameters.
//!
//! Nothing is inferred that is not declared; any inconsistency is an error.

use anyhow::{bail, Context, Result};
use serde_json::Value as Json;

use crate::manifest::{Encoding, FillWhen, InputField, InputKind, Manifest};

/// Validated, coerced value of one raw input field.
#[derive(Debug, Clone, PartialEq)]
pub enum RawValue {
    Integer(i64),
    Float(f64),
    Category(String),
    Missing,
}

/// Build the full feature vector for one sample.
pub fn build_features(manifest: &Manifest, inputs: &Json) -> Result<Vec<f32>> {
    let object = inputs
        .as_object()
        .with_context(|| "inference input must be a JSON object")?;

    let mut raw = Vec::with_capacity(manifest.inputs.len());
    for field in &manifest.inputs {
        raw.push((field, coerce_input(field, object.get(&field.name))?));
    }

    let mut features = Vec::with_capacity(manifest.features.len());
    for transform in &manifest.features {
        let (field, value) = raw
            .iter()
            .find(|(field, _)| field.name == transform.source)
            .with_context(|| format!("input '{}' disappeared", transform.source))?;
        let encoded = match encode_feature(transform, field, value) {
            Ok(value) => value,
            // Inline the cause instead of a bare context: users (and the
            // contract tests) see the full reason in one message, e.g.
            // "feature 'age_filled': source input 'age' is missing and
            // feature 'age_filled' has no fill rule".
            Err(error) => bail!("feature '{}': {error}", transform.name),
        };
        let scaled = match transform.scale {
            Some(scale) => (encoded - scale.mean) / scale.std,
            None => encoded,
        };
        let value = scaled as f32;
        if !value.is_finite() {
            bail!("feature '{}' produced a non-finite value", transform.name);
        }
        features.push(value);
    }

    if let Some(width) = manifest.runtime_tensor_width() {
        if features.len() != width {
            bail!(
                "built {} features but the model expects a width of {}",
                features.len(),
                width
            );
        }
    }
    Ok(features)
}

/// Coerce and validate one JSON input against its declared field.
pub fn coerce_input(field: &InputField, value: Option<&Json>) -> Result<RawValue> {
    let missing = match value {
        None | Some(Json::Null) => true,
        Some(Json::String(text)) => text.trim().is_empty(),
        _ => false,
    };

    if missing {
        if field.required {
            bail!("input '{}' is required", field.name);
        }
        return Ok(RawValue::Missing);
    }

    let value = value.expect("checked above");
    match field.kind {
        InputKind::Integer => {
            let number = json_number(value)
                .with_context(|| format!("input '{}' must be a number", field.name))?;
            if number.fract() != 0.0 {
                bail!("input '{}' must be a whole number", field.name);
            }
            // `as i64` saturates silently on overflow; reject instead so a
            // garbage input (1e300) is an honest error, not i64::MAX.
            if !(i64::MIN as f64..=i64::MAX as f64).contains(&number) {
                bail!("input '{}' is out of the 64-bit integer range", field.name);
            }
            let int = number as i64;
            check_range(field, number)?;
            Ok(RawValue::Integer(int))
        }
        InputKind::Float => {
            let number = json_number(value)
                .with_context(|| format!("input '{}' must be a number", field.name))?;
            check_range(field, number)?;
            if !number.is_finite() {
                bail!("input '{}' must be finite", field.name);
            }
            Ok(RawValue::Float(number))
        }
        InputKind::Categorical => {
            let text = value
                .as_str()
                .with_context(|| format!("input '{}' must be a string", field.name))?
                .trim()
                .to_lowercase();
            let known = field
                .options
                .iter()
                .any(|option| option.to_lowercase() == text);
            if !known {
                bail!(
                    "input '{}' does not allow value '{}'; expected one of [{}]",
                    field.name,
                    text,
                    field.options.join(", ")
                );
            }
            Ok(RawValue::Category(text))
        }
    }
}

fn json_number(value: &Json) -> Option<f64> {
    value.as_f64().or_else(|| value.as_i64().map(|v| v as f64))
}

fn check_range(field: &InputField, value: f64) -> Result<()> {
    if let Some(min) = field.min {
        if value < min {
            bail!("input '{}' must be >= {}", field.name, min);
        }
    }
    if let Some(max) = field.max {
        if value > max {
            bail!("input '{}' must be <= {}", field.name, max);
        }
    }
    Ok(())
}

/// Encode one feature from its validated raw value.
fn encode_feature(
    transform: &crate::manifest::FeatureTransform,
    field: &InputField,
    value: &RawValue,
) -> Result<f64> {
    // Apply fill rule first.
    let filled: Json = match (value, &transform.fill) {
        (RawValue::Missing, Some(fill)) => fill_value(field, fill)?,
        (RawValue::Missing, None) => {
            bail!(
                "source input '{}' is missing and feature '{}' has no fill rule",
                field.name,
                transform.name
            )
        }
        (RawValue::Float(number), Some(fill))
            if fill.when == FillWhen::MissingOrZero && *number == 0.0 =>
        {
            fill_value(field, fill)?
        }
        (RawValue::Integer(number), Some(fill))
            if fill.when == FillWhen::MissingOrZero && *number == 0 =>
        {
            fill_value(field, fill)?
        }
        (value, _) => match value {
            RawValue::Integer(number) => serde_json::json!(*number as f64),
            RawValue::Float(number) => serde_json::json!(*number),
            RawValue::Category(text) => Json::String(text.clone()),
            RawValue::Missing => unreachable!("handled above"),
        },
    };

    match &transform.encoding {
        Encoding::Identity => match filled {
            serde_json::Value::Number(number) => Ok(number
                .as_f64()
                .expect("json numbers round-trip through f64")),
            other => bail!(
                "identity feature '{}' needs a numeric value, got {other}",
                transform.name
            ),
        },
        Encoding::OneHot { category } => {
            let text = filled
                .as_str()
                .with_context(|| "one-hot feature needs a categorical source")?;
            // Full Unicode folding, matching acceptance validation
            // (manifest.rs and the categorical branch above): an ASCII-only
            // compare here would accept e.g. 'ÉLITE' as valid input but
            // then encode it as 0 — silently wrong features.
            Ok(if text.to_lowercase() == category.to_lowercase() {
                1.0
            } else {
                0.0
            })
        }
    }
}

fn fill_value(field: &InputField, fill: &crate::manifest::FillRule) -> Result<Json> {
    let value = fill.value.clone();
    match field.kind {
        InputKind::Categorical => {
            let text = value
                .as_str()
                .with_context(|| "categorical fill must be a string")?
                .to_lowercase();
            let known = field
                .options
                .iter()
                .any(|option| option.to_lowercase() == text);
            if !known {
                bail!(
                    "fill value '{}' is not an option of input '{}'",
                    text,
                    field.name
                );
            }
            Ok(Json::from(text))
        }
        InputKind::Integer | InputKind::Float => value
            .as_f64()
            .map(Json::from)
            .with_context(|| "numeric fill must be a number"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::tests::minimal_manifest;
    use serde_json::json;

    fn demo_inputs() -> Json {
        json!({ "size": 20.0, "color": "Blue" })
    }

    #[test]
    fn builds_features_in_declared_order() {
        let manifest = minimal_manifest();
        let features = build_features(&manifest, &demo_inputs()).expect("features");
        assert_eq!(features, vec![20.0, 1.0]);
    }

    #[test]
    fn applies_standardization() {
        let mut manifest = minimal_manifest();
        manifest.features[0].scale = Some(crate::manifest::ScaleParams {
            mean: 10.0,
            std: 5.0,
        });
        let features = build_features(&manifest, &demo_inputs()).expect("features");
        assert!((features[0] - 2.0).abs() < 1e-6);
    }

    #[test]
    fn applies_missing_fill() {
        let mut manifest = minimal_manifest();
        manifest.inputs[0].required = false;
        manifest.inputs[0].nullable = true;
        manifest.features[0].fill = Some(crate::manifest::FillRule {
            when: FillWhen::Missing,
            value: json!(12.0),
        });
        manifest.features[0].scale = Some(crate::manifest::ScaleParams {
            mean: 10.0,
            std: 2.0,
        });
        let features =
            build_features(&manifest, &json!({ "size": null, "color": "red" })).expect("features");
        assert!((features[0] - 1.0).abs() < 1e-6, "{features:?}");
    }

    #[test]
    fn applies_missing_or_zero_fill() {
        let mut manifest = minimal_manifest();
        manifest.features[0].fill = Some(crate::manifest::FillRule {
            when: FillWhen::MissingOrZero,
            value: json!(50.0),
        });
        let features =
            build_features(&manifest, &json!({ "size": 0, "color": "red" })).expect("features");
        assert_eq!(features[0], 50.0);
    }

    #[test]
    fn rejects_required_missing_input() {
        let manifest = minimal_manifest();
        let error = build_features(&manifest, &json!({ "size": 3.0 }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("required"), "{error}");
    }

    #[test]
    fn rejects_out_of_range() {
        let manifest = minimal_manifest();
        let error = build_features(&manifest, &json!({ "size": 500.0, "color": "red" }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("must be <="), "{error}");
    }

    #[test]
    fn rejects_unknown_category() {
        let manifest = minimal_manifest();
        let error = build_features(&manifest, &json!({ "size": 5.0, "color": "green" }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("green"), "{error}");
    }

    #[test]
    fn rejects_fractional_integer() {
        let manifest = minimal_manifest();
        let _error = build_features(
            &manifest,
            &json!({ "size": 1, "color": "red", "pclass": 2.5 }),
        )
        .map(|_| ())
        .err()
        .map(|e| e.to_string());
        // pclass isn't in this manifest; the relevant check is coercion of
        // integers — verify via a dedicated manifest instead.
        let mut manifest = minimal_manifest();
        manifest.inputs[0].kind = InputKind::Integer;
        let error = build_features(&manifest, &json!({ "size": 2.5, "color": "red" }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("whole number"), "{error}");
        let _ = error;
    }

    #[test]
    fn missing_without_fill_is_an_error() {
        let mut manifest = minimal_manifest();
        manifest.inputs[0].required = false;
        let error = build_features(&manifest, &json!({ "color": "red" }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("no fill rule"), "{error}");
    }
}

#[cfg(test)]
mod integer_range_tests {
    use super::*;
    use crate::manifest::tests::minimal_manifest;
    use serde_json::json;

    #[test]
    fn rejects_integers_outside_the_i64_range() {
        // Regression: `as i64` saturates silently, turning 1e300 into
        // i64::MAX — wrong data with no error. Now it is rejected.
        let mut manifest = minimal_manifest();
        manifest.inputs[0].kind = InputKind::Integer;
        manifest.inputs[0].min = None;
        manifest.inputs[0].max = None;
        let error = build_features(&manifest, &json!({ "size": 1e300, "color": "red" }))
            .unwrap_err()
            .to_string();
        assert!(error.contains("out of the 64-bit integer range"), "{error}");
    }
}
