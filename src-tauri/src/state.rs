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
use std::sync::{Arc, RwLock};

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
    let entries = open_pmi_core::scan_models_root(&state.models_dir).unwrap_or_default();
    if let Ok(mut registry) = state.registry.write() {
        *registry = entries;
    };
}

/// Re-read one model directory after training or an import replaced its
/// artifacts, swap the entry in place, then drop any resident session so
/// the next inference loads the fresh artifact instead of silently
/// reusing the previous model.
///
/// This reads the single model *directory* through
/// [`open_pmi_core::read_model_entry`]. An earlier version scanned it as
/// a models *root* — a model directory holds files, not model
/// subdirectories, so the scan always found nothing and replaced the
/// healthy entry with a "model directory disappeared" tombstone after
/// every successful training run. That was the root cause of retrained
/// Titanic/Diabetes models showing up as unavailable.
pub fn reload_model(app: &tauri::AppHandle, model_id: &str) {
    let state = app.state::<AppState>();
    // A model id is joined onto the models root; refuse anything that is
    // not a plain slug so a caller can never point the reload at a
    // directory outside it.
    if !open_pmi_core::is_valid_model_id(model_id) {
        eprintln!("reload_model refused an invalid model id: {model_id}");
        return;
    }
    let dir = state.models_dir.join(model_id);
    // The entry's origin is the model's own directory: the engine joins
    // it with the manifest's relative artifact path, so anything else
    // (an earlier version passed the models root) makes the fresh
    // artifact unresolvable — the "successfully retrained model cannot
    // be loaded" failure.
    let entry = open_pmi_core::read_model_entry(&dir);
    // The artifact changed on disk: a resident session would keep
    // serving the previous model, so it is dropped and lazily reloaded
    // from the fresh entry on the next use.
    let _ = state.engine.unload(model_id);
    // The `;` is load-bearing: as a tail expression the scrutinee
    // temporary (holding a write guard borrowed from `state`) would be
    // dropped after the locals, which is E0597. Same pattern as
    // `reload_registry` above.
    if let Ok(mut registry) = state.registry.write() {
        match registry
            .iter_mut()
            .find(|existing| existing.manifest.id == model_id)
        {
            Some(existing) => *existing = entry,
            None => {
                // Only adopt the entry when the model directory actually
                // exists: a reload of an unknown id must not plant a
                // permanent "broken" tombstone that survives until the
                // next restart.
                if dir.is_dir() {
                    registry.push(entry);
                } else {
                    eprintln!(
                        "reload_model: no directory {} to reload; the registry is unchanged",
                        dir.display()
                    );
                }
            }
        }
    };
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
