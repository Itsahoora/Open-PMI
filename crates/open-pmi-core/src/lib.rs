//! # Open-PMI Core — the Polar Observatory shared library
//!
//! Pure, platform-free logic shared by every Polar Observatory runtime:
//!
//! * [`manifest`] — the versioned model metadata contract,
//! * [`legacy`] — the pre-Polar `metadata.json` adapter,
//! * [`registry`] — model discovery and lifecycle states,
//! * [`preprocess`] — input validation and feature construction,
//! * [`output`] — tensor interpretation into typed predictions,
//! * [`artifact`] — integrity hashing and atomic staged imports,
//! * [`dataset`] — CSV loading and evaluation math,
//! * [`experiments`] — experiment records, lineage and the JSONL store.
//!
//! The desktop shell (Tauri) and the browser runtime both build on this
//! contract, which is why it must not depend on any UI or inference
//! backend crate.

pub mod artifact;
pub mod dataset;
pub mod experiments;
pub mod legacy;
pub mod manifest;
pub mod output;
pub mod preprocess;
pub mod registry;

pub use artifact::{
    install_staged, promote_trained_dir, read_model_dir, safe_join, sha256_bytes, sha256_file,
    validate_staged, write_atomic, ImportReport, StagedFiles,
};
pub use dataset::{
    load_dataset, summarize_binary, ClassificationSummary, EvalDataset, EvalRow, ScoredRow,
};
pub use experiments::{
    generate_run_id, ExperimentRecord, ExperimentStatus, ExperimentStore, LineageNode,
};
pub use legacy::manifest_from_legacy;
pub use manifest::{
    is_valid_model_id, ArtifactFormat, ClassLabels, CsvRef, DatasetRef, FeatureTransform,
    InputField, InputKind, Manifest, OutputSpec, TaskKind, MANIFEST_SCHEMA_VERSION,
};
pub use output::{interpret_batch, interpret_row, Prediction, RawTensor};
pub use preprocess::{build_features, coerce_input, RawValue};
pub use registry::{read_model_entry, scan_models_root, ModelStatus, RegistryEntry};

/// Semantic version of the application, kept in sync with
/// package.json / tauri.conf.json.
pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// End-to-end contract test: legacy metadata → manifest → features →
    /// outputs → evaluation math. This is the invariant that guarantees
    /// existing Titanic installations keep working after the update.
    #[test]
    fn legacy_pipeline_end_to_end() {
        let repo_root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let metadata_path = repo_root.join("src-tauri/models/titanic/metadata.json");
        let Ok(document) = std::fs::read_to_string(&metadata_path) else {
            eprintln!("legacy titanic metadata not present; skipping e2e");
            return;
        };
        let value: serde_json::Value =
            serde_json::from_str(&document).expect("legacy metadata parses");
        let manifest = manifest_from_legacy("titanic", &value).expect("adapts");

        // A first-class passenger with typical values.
        let inputs = json!({
            "pclass": 1,
            "sex": "female",
            "age": 29.0,
            "sibsp": 0,
            "parch": 0,
            "fare": 71.2833,
            "embarked": "C"
        });
        let features = build_features(&manifest, &inputs).expect("features build");
        assert_eq!(features.len(), 8);
        assert!(features.iter().all(|v| v.is_finite()));

        // The Sex_male feature must be 0 for a female passenger after
        // standardization (0 - mean) / std.
        let male = manifest
            .features
            .iter()
            .position(|f| f.name == "Sex_male")
            .expect("Sex_male feature");
        assert!(
            features[male] < 0.0,
            "female passengers encode Sex_male below the mean"
        );

        // Simulate the zipmap=False output of the sklearn export.
        let tensors = vec![RawTensor {
            shape: vec![1, 2],
            data: vec![0.62, 0.38],
        }];
        let predictions = interpret_batch(&manifest, &tensors).expect("interprets");
        let prediction = &predictions[0];
        assert_eq!(prediction.predicted_class, Some(0));
        assert_eq!(
            prediction.predicted_label.as_deref(),
            Some("Did not survive")
        );

        // Evaluation math over the simulated outputs.
        let scored_rows: Vec<ScoredRow> = predictions
            .iter()
            .map(|p| ScoredRow {
                probability: p.positive_probability,
                prediction: p.predicted_class,
                target: Some(1.0),
            })
            .collect();
        let summary = summarize_binary(&scored_rows);
        assert_eq!(summary.labeled_rows, 1);
    }
}
