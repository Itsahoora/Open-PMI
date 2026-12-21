//! # System health and diagnostics
//!
//! Reports only what the runtime can actually observe: application
//! identity, the resolved ONNX Runtime, resident sessions, Python
//! availability, storage sizes and per-model errors. Nothing here is
//! synthesized.

use std::path::Path;

use serde::Serialize;
use serde_json::{json, Value as Json};

use open_pmi_core::registry::ModelStatus;

use crate::state::AppState;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct DiagnosticsReport {
    pub app_version: String,
    pub app_identifier: String,
    pub runtime: String,
    pub platform: String,
    pub arch: String,
    pub os_family: String,
    pub onnx_runtime: Json,
    pub python: Json,
    pub training: Json,
    pub models: Json,
    pub storage: Json,
    pub datasets: Vec<Json>,
    pub warnings: Vec<String>,
}

/// Recursively sum file sizes without following symlinks: the models
/// directory is user-writable and a symlink loop must not be able to
/// overflow the stack.
fn directory_size(path: &Path) -> u64 {
    let mut total = 0;
    if let Ok(entries) = std::fs::read_dir(path) {
        for entry in entries.filter_map(|entry| entry.ok()) {
            let entry_path = entry.path();
            // DirEntry::metadata does not traverse symlinks (lstat
            // semantics), so a symlink loop can neither recurse forever
            // nor overflow the stack.
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if metadata.is_dir() {
                total += directory_size(&entry_path);
            } else {
                total += metadata.len();
            }
        }
    }
    total
}

pub fn build(state: &AppState, app_version: &str, app_identifier: &str) -> DiagnosticsReport {
    let mut warnings = Vec::new();

    // ONNX Runtime status — observed, not assumed.
    let onnx_runtime = match state.engine.runtime_status() {
        Ok(message) => {
            let loaded = state.engine.loaded_models();
            json!({
                "available": true,
                "status": message,
                "resident_sessions": loaded.len(),
                "loaded_models": loaded,
                "max_resident_sessions": crate::engine::MAX_RESIDENT_SESSIONS,
                "library": state
                    .engine
                    .runtime_library
                    .read()
                    .ok()
                    .and_then(|guard| guard.clone())
                    .map(|path| path.display().to_string()),
            })
        }
        Err(message) => {
            warnings.push(message.clone());
            json!({
                "available": false,
                "status": message,
                "resident_sessions": 0,
                "loaded_models": [],
            })
        }
    };

    let python = json!({
        "available": state.training.python_available(),
        "command": state.training.python_description(),
        "checked": crate::python::candidate_descriptions(),
    });
    if !state.training.python_available() {
        warnings.push(
            "no Python interpreter found; the Training Lab will not be able to run jobs"
                .to_string(),
        );
    }

    let registry = state
        .registry
        .read()
        .map(|entries| entries.clone())
        .unwrap_or_default();
    let loaded_count = registry
        .iter()
        .filter(|entry| state.engine.is_loaded(&entry.manifest.id))
        .count();
    let broken: Vec<Json> = registry
        .iter()
        .filter(|entry| entry.status == ModelStatus::Broken)
        .map(|entry| {
            json!({
                "id": entry.manifest.id,
                "error": entry.error,
            })
        })
        .collect();
    if !broken.is_empty() {
        warnings.push(format!(
            "{} model(s) failed to load; check the model catalog",
            broken.len()
        ));
    }

    let models = json!({
        "registered": registry.len(),
        "loaded": loaded_count,
        "discovered": registry
            .iter()
            .filter(|e| e.status == ModelStatus::Discovered)
            .count(),
        "broken": broken.len(),
        "artifacts_bytes": registry
            .iter()
            .filter_map(|entry| entry.artifact_size)
            .sum::<u64>(),
    });

    let experiments = state.experiments_store().list().unwrap_or_default();
    let running_jobs = state
        .training
        .list()
        .map(|jobs| {
            jobs.iter()
                .filter(|job| {
                    matches!(
                        job.status,
                        crate::training::JobStatus::Queued | crate::training::JobStatus::Running
                    )
                })
                .count()
        })
        .unwrap_or(0);
    let training = json!({
        "python_available": state.training.python_available(),
        "queued_or_running": running_jobs,
    });

    let storage = json!({
        "layout": crate::state::storage_layout(state),
        "models_bytes": directory_size(&state.models_dir),
        "experiments_bytes": std::fs::metadata(&state.experiments_path)
            .map(|meta| meta.len())
            .unwrap_or(0),
        "experiment_records": experiments.len(),
    });

    let mut datasets = Vec::new();
    for name in crate::training::ALLOWED_DATASETS {
        let path = state.data_dir.join(name);
        let entry = json!({
            "name": name,
            "available": path.is_file(),
            "bytes": path.metadata().map(|meta| meta.len()).ok(),
        });
        datasets.push(entry);
    }

    DiagnosticsReport {
        app_version: app_version.to_string(),
        app_identifier: app_identifier.to_string(),
        runtime: "tauri-desktop".to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        os_family: std::env::consts::FAMILY.to_string(),
        onnx_runtime,
        python,
        training,
        models,
        storage,
        datasets,
        warnings,
    }
}
