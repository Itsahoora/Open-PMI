//! # Tauri command surface
//!
//! The generic inference contract (`run_inference`) and the supporting
//! registry, training, experiment, diagnostics and dataset commands.
//! Every command returns honest errors; nothing degrades silently.

use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use tauri::State;

use open_pmi_core::artifact::{ImportReport, StagedFiles};
use open_pmi_core::dataset::{load_dataset, summarize_binary, EvalDataset, ScoredRow};
use open_pmi_core::preprocess::build_features;
use open_pmi_core::registry::{ModelStatus, RegistryEntry};

use crate::engine::InferenceResult;
use crate::state::{entry_with_status, AppState};
use crate::training::{JobSnapshot, TrainingSpec};

/// Refuse a model id before it is joined onto a filesystem path anywhere.
fn require_valid_model_id(model_id: &str) -> Result<(), String> {
    if !open_pmi_core::is_valid_model_id(model_id) {
        return Err(format!(
            "model id '{model_id}' is not a lowercase [a-z0-9-] slug"
        ));
    }
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub identifier: String,
    pub platform: String,
    pub arch: String,
    pub runtime: String,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        name: "Open-PMI Polar Observatory".to_string(),
        version: open_pmi_core::APP_VERSION.to_string(),
        identifier: "com.minilab.mini".to_string(),
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        runtime: "tauri-desktop".to_string(),
    }
}

/// List every registered model with its live session status.
#[tauri::command]
pub fn registry_list(state: State<'_, AppState>) -> Result<Vec<RegistryEntry>, String> {
    let registry = state.registry.read().map_err(|error| error.to_string())?;
    Ok(registry
        .iter()
        .map(|entry| entry_with_status(&state.engine, entry))
        .collect())
}

#[tauri::command]
pub fn model_get(state: State<'_, AppState>, model_id: String) -> Result<RegistryEntry, String> {
    state
        .registry
        .read()
        .map_err(|error| error.to_string())?
        .iter()
        .find(|entry| entry.manifest.id == model_id)
        .map(|entry| entry_with_status(&state.engine, entry))
        .ok_or_else(|| format!("no model registered as '{model_id}'"))
}

/// Load one model's session (lazy; idempotent).
#[tauri::command]
pub async fn model_load(
    state: State<'_, AppState>,
    model_id: String,
) -> Result<RegistryEntry, String> {
    require_valid_model_id(&model_id)?;
    let entry = state
        .registry_entry(&model_id)
        .ok_or_else(|| format!("no model registered as '{model_id}'"))?;
    if entry.status == ModelStatus::Broken {
        return Err(entry
            .error
            .clone()
            .unwrap_or_else(|| "model is broken".to_string()));
    }
    state
        .engine
        .load(&entry)
        .map_err(|error| format!("{error:#}"))?;
    Ok(entry_with_status(&state.engine, &entry))
}

/// Unload one model's session, releasing memory.
#[tauri::command]
pub async fn model_unload(
    state: State<'_, AppState>,
    model_id: String,
) -> Result<RegistryEntry, String> {
    require_valid_model_id(&model_id)?;
    state
        .engine
        .unload(&model_id)
        .map_err(|error| error.to_string())?;
    state
        .registry_entry(&model_id)
        .map(|entry| entry_with_status(&state.engine, &entry))
        .ok_or_else(|| format!("no model registered as '{model_id}'"))
}

/// Reload after the artifact changed on disk (training, import).
#[tauri::command]
pub async fn model_reload(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    model_id: String,
) -> Result<RegistryEntry, String> {
    require_valid_model_id(&model_id)?;
    crate::state::reload_model(&app, &model_id);
    let entry = state
        .registry_entry(&model_id)
        .ok_or_else(|| format!("no model registered as '{model_id}'"))?;
    state
        .engine
        .reload(&entry)
        .map_err(|error| format!("{error:#}"))?;
    Ok(entry_with_status(&state.engine, &entry))
}

/// The generic inference contract: validate raw inputs against the
/// manifest, build features, run the session, interpret the outputs.
#[tauri::command]
pub async fn run_inference(
    state: State<'_, AppState>,
    model_id: String,
    inputs: Json,
) -> Result<InferenceResult, String> {
    require_valid_model_id(&model_id)?;
    let entry = state
        .registry_entry(&model_id)
        .ok_or_else(|| format!("no model registered as '{model_id}'"))?;
    if !state.engine.is_loaded(&model_id) {
        state
            .engine
            .load(&entry)
            .map_err(|error| format!("{error:#}"))?;
    }
    state
        .engine
        .run_inference(&entry, &inputs)
        .map_err(|error| format!("{error:#}"))
}

/// Result of a held-out evaluation run over the model's dataset.
#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct EvaluationRun {
    pub model_id: String,
    pub dataset: EvalDataset,
    pub rows: Vec<Json>,
    pub summary: open_pmi_core::ClassificationSummary,
    pub metrics_note: Option<String>,
}

/// Run the model over its referenced dataset and compute the summary
/// from real outputs. `limit` caps the number of rows evaluated.
#[tauri::command]
pub async fn evaluate_model(
    state: State<'_, AppState>,
    model_id: String,
    limit: Option<usize>,
) -> Result<EvaluationRun, String> {
    require_valid_model_id(&model_id)?;
    let entry = state
        .registry_entry(&model_id)
        .ok_or_else(|| format!("no model registered as '{model_id}'"))?;
    if !state.engine.is_loaded(&model_id) {
        state
            .engine
            .load(&entry)
            .map_err(|error| format!("{error:#}"))?;
    }
    let dataset =
        load_dataset(&state.data_dir, &entry.manifest).map_err(|error| format!("{error:#}"))?;
    let limit = limit.unwrap_or(usize::MAX);

    // Build feature rows; preprocessing errors skip rows honestly.
    let mut prepared: Vec<(&open_pmi_core::EvalRow, Vec<f32>)> =
        Vec::with_capacity(dataset.rows.len().min(limit));
    let mut skipped = 0usize;
    for row in dataset.rows.iter().take(limit) {
        match build_features(&entry.manifest, &row.inputs) {
            Ok(features) => prepared.push((row, features)),
            Err(_) => skipped += 1,
        }
    }
    if prepared.is_empty() {
        return Err("no dataset rows could be preprocessed for this model".to_string());
    }

    let feature_rows: Vec<Vec<f32>> = prepared
        .iter()
        .map(|(_, features)| features.clone())
        .collect();
    let predictions = state
        .engine
        .run_rows(&entry.manifest, feature_rows)
        .map_err(|error| format!("{error:#}"))?;
    // The batch must be scored completely: a model whose output row count
    // differs from its input row count must not silently shrink the
    // evaluation to whatever `zip` happens to pair up.
    if predictions.len() != prepared.len() {
        return Err(format!(
            "the model returned {} predictions for {} input rows; refusing to \
             evaluate a partial batch",
            predictions.len(),
            prepared.len()
        ));
    }

    let mut scored_rows: Vec<ScoredRow> = Vec::with_capacity(predictions.len());
    let mut row_json = Vec::with_capacity(predictions.len());
    for ((row, _features), prediction) in prepared.iter().zip(predictions.iter()) {
        scored_rows.push(ScoredRow {
            probability: prediction.positive_probability,
            prediction: prediction.predicted_class,
            target: row.target,
        });
        row_json.push(serde_json::json!({
            "inputs": row.inputs,
            "target": row.target,
            "prediction": prediction.predicted_class,
            "prediction_label": prediction.predicted_label,
            "probability": prediction.probabilities,
            "positive_probability": prediction.positive_probability,
        }));
    }
    let summary = summarize_binary(&scored_rows);
    let metrics_note = if skipped > 0 {
        Some(format!(
            "{skipped} dataset rows were skipped during preprocessing"
        ))
    } else {
        None
    };

    Ok(EvaluationRun {
        model_id: model_id.clone(),
        dataset,
        rows: row_json,
        summary,
        metrics_note,
    })
}

/// Staged import payload: file bytes read by the frontend.
#[derive(Debug, Deserialize)]
pub struct ImportPayload {
    pub manifest: Vec<u8>,
    pub artifact: Vec<u8>,
    #[serde(default)]
    pub sidecars: Vec<Sidecar>,
}

#[derive(Debug, Deserialize)]
pub struct Sidecar {
    pub name: String,
    pub bytes: Vec<u8>,
}

/// Import a model after validating the manifest, the artifact integrity
/// hash and the contract. Installation is atomic.
#[tauri::command]
pub async fn model_import(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    payload: ImportPayload,
) -> Result<ImportReport, String> {
    let files = StagedFiles {
        manifest_bytes: payload.manifest,
        artifact_bytes: payload.artifact,
        sidecars: payload
            .sidecars
            .into_iter()
            .map(|sidecar| (sidecar.name, sidecar.bytes))
            .collect(),
    };
    let report = open_pmi_core::install_staged(&state.models_dir, &files)
        .map_err(|error| format!("{error:#}"))?;
    // Register the new model immediately.
    crate::state::reload_model(&app, &report.model_id);
    Ok(report)
}

/// Check what an import would do without installing anything.
#[tauri::command]
pub async fn model_import_preview(payload: ImportPayload) -> Result<serde_json::Value, String> {
    let files = StagedFiles {
        manifest_bytes: payload.manifest,
        artifact_bytes: payload.artifact,
        sidecars: payload
            .sidecars
            .into_iter()
            .map(|sidecar| (sidecar.name, sidecar.bytes))
            .collect(),
    };
    match open_pmi_core::validate_staged(&files) {
        Ok((manifest, warnings)) => Ok(serde_json::json!({
            "ok": true,
            "manifest": manifest,
            "warnings": warnings,
            "computed_sha256": open_pmi_core::sha256_bytes(&files.artifact_bytes),
            "artifact_size": files.artifact_bytes.len(),
        })),
        Err(error) => Ok(serde_json::json!({
            "ok": false,
            "error": format!("{error:#}"),
        })),
    }
}

/// Enqueue a real training job. Events: training://update, :progress, :log.
#[tauri::command]
pub fn training_start(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    spec: TrainingSpec,
) -> Result<String, String> {
    state
        .training
        .enqueue(&app, spec)
        .map_err(|error| format!("{error:#}"))
}

#[tauri::command]
pub fn training_cancel(state: State<'_, AppState>, job_id: String) -> Result<bool, String> {
    state
        .training
        .cancel(&job_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn training_list(state: State<'_, AppState>) -> Result<Vec<JobSnapshot>, String> {
    state.training.list().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn training_clear_finished(state: State<'_, AppState>) -> Result<(), String> {
    state
        .training
        .clear_finished()
        .map_err(|error| error.to_string())
}

/// Full experiment history, newest first.
#[tauri::command]
pub fn experiments_list(
    state: State<'_, AppState>,
) -> Result<Vec<open_pmi_core::ExperimentRecord>, String> {
    state
        .experiments_store()
        .list()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn diagnostics(
    state: State<'_, AppState>,
) -> Result<crate::diagnostics::DiagnosticsReport, String> {
    Ok(crate::diagnostics::build(
        &state,
        open_pmi_core::APP_VERSION,
        "com.minilab.mini",
    ))
}

/// Read a bundled dataset CSV as text (for the Dataset Observatory).
#[tauri::command]
pub async fn read_dataset(state: State<'_, AppState>, name: String) -> Result<DatasetText, String> {
    let allowed: Vec<&str> = crate::training::ALLOWED_DATASETS.to_vec();
    if !allowed.contains(&name.as_str()) {
        return Err(format!(
            "dataset '{name}' is not bundled; available: {}",
            allowed.join(", ")
        ));
    }
    let path = state.data_dir.join(&name);
    let text = std::fs::read_to_string(&path)
        .map_err(|error| format!("could not read {}: {error}", path.display()))?;
    Ok(DatasetText { name, text })
}

#[derive(Debug, Serialize)]
pub struct DatasetText {
    pub name: String,
    pub text: String,
}

/// Structured info about the import capability of this runtime.
#[tauri::command]
pub fn runtime_capabilities(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    let runtime_ok = state.engine.runtime_status().is_ok();
    Ok(serde_json::json!({
        "runtime": "tauri-desktop",
        "native_inference": runtime_ok,
        "native_training": state.training.python_available(),
        "python": state.training.python_description(),
        "model_import": true,
        "experiments": true,
        "updates": true,
        "engine_companion": false,
    }))
}
