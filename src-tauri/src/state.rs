//! # Application state
//!
//! Shared, concurrency-safe state for the desktop shell:
//!
//! * the registry of discovered models (manifests + status),
//! * the ONNX Runtime engine (sessions),
//! * the training job manager,
//! * resolved writable directories (models / training / data / experiments),
//! * the detected Python interpreter.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};

use serde_json::{json, Value as Json};
use tauri::Manager;

use open_pmi_core::experiments::ExperimentStore;
use open_pmi_core::registry::{ModelStatus, RegistryEntry};

use crate::engine::Engine;
use crate::training::TrainingManager;

pub struct AppState {
    /// Model registry: manifests and on-disk status, keyed by model id.
    pub registry: RwLock<Vec<RegistryEntry>>,
    /// The models root (writable app-data directory).
    pub models_dir: PathBuf,
    /// Training scripts (bundled resources or the repository in dev).
    pub training_dir: PathBuf,
    /// Bundled datasets.
    pub data_dir: PathBuf,
    /// Experiments JSONL file.
    pub experiments_path: PathBuf,
    /// The detected Python launcher, if any.
    pub python_command: Option<crate::python::PythonCommand>,
    /// Inference engine with lazy per-model sessions.
    pub engine: Arc<Engine>,
    /// Training job queue.
    pub training: TrainingManager,
}

impl AppState {
    pub fn registry_entry(&self, model_id: &str) -> Option<RegistryEntry> {
        self.registry
            .read()
            .ok()?
            .iter()
            .find(|entry| entry.manifest.id == model_id)
            .cloned()
    }

    pub fn experiments_store(&self) -> ExperimentStore {
        ExperimentStore::new(&self.experiments_path)
    }
}

/// Reload every model directory entry (kept for full refreshes).
pub fn reload_registry(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let entries = open_pmi_core::scan_models_root(&state.models_dir, &state.models_dir_string())
        .unwrap_or_default();
    if let Ok(mut registry) = state.registry.write() {
        *registry = entries;
    };
}

/// Re-scan one model directory after training or import and swap the
/// entry in place, then reload its session if one was resident.
pub fn reload_model(app: &tauri::AppHandle, model_id: &str) {
    let state = app.state::<AppState>();
    let dir = state.models_dir.join(model_id);
    let origin = state.models_dir_string();
    let entry = open_pmi_core::scan_models_root(&dir, &origin)
        .ok()
        .and_then(|entries| entries.into_iter().next())
        .or_else(|| {
            // The directory may have been removed; keep an honest tombstone.
            Some(RegistryEntry {
                manifest: open_pmi_core::Manifest {
                    schema_version: open_pmi_core::MANIFEST_SCHEMA_VERSION,
                    id: model_id.to_string(),
                    name: model_id.to_string(),
                    description: String::new(),
                    version: "0.0.0".to_string(),
                    author: None,
                    framework: None,
                    format: open_pmi_core::ArtifactFormat::Onnx,
                    task: open_pmi_core::TaskKind::BinaryClassification,
                    tags: vec![],
                    dataset: None,
                    inputs: vec![],
                    features: vec![],
                    outputs: open_pmi_core::OutputSpec::BinaryProbability {
                        positive_index: 1,
                        threshold: 0.5,
                    },
                    metrics: None,
                    training: None,
                    artifact: None,
                    runtime: None,
                    class_labels: open_pmi_core::ClassLabels::default(),
                    limitations: None,
                    disclaimer: None,
                    training_date: None,
                },
                status: ModelStatus::Broken,
                origin,
                artifact_size: None,
                error: Some("model directory disappeared".to_string()),
                legacy: false,
            })
        });
    if let Some(entry) = entry {
        if let Ok(mut registry) = state.registry.write() {
            match registry
                .iter_mut()
                .find(|existing| existing.manifest.id == model_id)
            {
                Some(existing) => *existing = entry,
                None => registry.push(entry),
            }
        }
    }
}

impl AppState {
    fn models_dir_string(&self) -> String {
        self.models_dir.display().to_string()
    }
}

/// Convenience helper producing a JSON description of the storage layout.
pub fn storage_layout(state: &AppState) -> Json {
    json!({
        "models_dir": state.models_dir.display().to_string(),
        "training_dir": state.training_dir.display().to_string(),
        "data_dir": state.data_dir.display().to_string(),
        "experiments_path": state.experiments_path.display().to_string(),
    })
}

/// Serialize a registry entry with its session-aware status.
pub fn entry_with_status(engine: &Engine, entry: &RegistryEntry) -> RegistryEntry {
    let mut copy = entry.clone();
    if engine.is_loaded(&entry.manifest.id) && copy.status != ModelStatus::Broken {
        copy.status = ModelStatus::Loaded;
    }
    copy
}

pub type SharedState = Arc<Mutex<()>>;
