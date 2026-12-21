//! # Execution Kernel (desktop) — ONNX Runtime session management
//!
//! Loads the platform ONNX Runtime library once, then manages one
//! lazily-created session per model with:
//!
//! * independent per-model sessions (concurrent models run in parallel),
//! * a bounded session cache with least-recently-used eviction,
//! * per-model error isolation — one broken artifact never blocks others,
//! * honest capability reporting when the runtime library is missing.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, RwLock};
use std::time::Instant;

use anyhow::{bail, Context, Result};
use ort::session::builder::{GraphOptimizationLevel, SessionBuilder};
use ort::session::{Session, SessionOutputs};
use ort::value::Tensor;
use serde::Serialize;
use serde_json::Value as Json;
use std::sync::Arc;

use open_pmi_core::manifest::{ArtifactFormat, Manifest};
use open_pmi_core::output::{interpret_batch, Prediction, RawTensor};
use open_pmi_core::preprocess::build_features;
use open_pmi_core::registry::RegistryEntry;

/// Maximum number of resident sessions. Eviction is least-recently-used
/// so comparing several models keeps the active set hot.
pub const MAX_RESIDENT_SESSIONS: usize = 6;

/// One resident session behind an Arc so inferences on different
/// models can run in parallel while each session stays serialized.
struct ResidentSession {
    session: Mutex<Session>,
}

/// The inference engine. Session maps are keyed by model id.
pub struct Engine {
    environment: OnceLock<ort::environment::Environment>,
    environment_error: RwLock<Option<String>>,
    sessions: Mutex<HashMap<String, Arc<ResidentSession>>>,
    usage_order: Mutex<Vec<String>>,
    /// Set at startup when a bundled runtime library was found.
    pub runtime_library: RwLock<Option<PathBuf>>,
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

impl Engine {
    pub fn new() -> Self {
        Self {
            environment: OnceLock::new(),
            environment_error: RwLock::new(None),
            sessions: Mutex::new(HashMap::new()),
            usage_order: Mutex::new(Vec::new()),
            runtime_library: RwLock::new(None),
        }
    }

    /// Probe the ONNX Runtime environment without loading a session.
    /// Used by diagnostics; never fabricates availability.
    pub fn runtime_status(&self) -> Result<String, String> {
        match self.environment() {
            Ok(_) => Ok("onnxruntime ready".to_string()),
            Err(error) => Err(format!("{error:#}")),
        }
    }

    /// True when the model's session is resident.
    pub fn is_loaded(&self, model_id: &str) -> bool {
        self.sessions
            .lock()
            .map(|sessions| sessions.contains_key(model_id))
            .unwrap_or(false)
    }

    /// Resident model ids in LRU order.
    pub fn loaded_models(&self) -> Vec<String> {
        self.usage_order
            .lock()
            .map(|order| order.clone())
            .unwrap_or_default()
    }

    /// Create a session for `entry` (or return an honest error).
    pub fn load(&self, entry: &RegistryEntry) -> Result<()> {
        if entry.manifest.format != ArtifactFormat::Onnx {
            bail!(
                "format '{}' cannot be executed by the native ONNX runtime; use the matching provider",
                entry.manifest.format.label()
            );
        }
        let dir = PathBuf::from(&entry.origin);
        let manifest = &entry.manifest;
        let artifact = manifest
            .artifact
            .as_ref()
            .map(|artifact| open_pmi_core::safe_join(&dir, &artifact.path))
            .transpose()?
            .with_context(|| "the manifest declares no artifact")?;

        // Verify integrity when the manifest pins a hash. A hashing
        // failure (permissions, a file being replaced mid-read) must
        // surface here — silently skipping the check would let a corrupt
        // artifact reach the session loader with an opaque error.
        if let Some(expected) = manifest.artifact.as_ref().and_then(|a| a.sha256.as_deref()) {
            let actual = open_pmi_core::sha256_file(&artifact)
                .with_context(|| format!("could not hash {}", artifact.display()))?;
            if !actual.eq_ignore_ascii_case(expected) {
                bail!(
                    "artifact integrity check failed for {}: expected {expected}, found {actual}",
                    entry.manifest.id
                );
            }
        }

        let environment = self.environment()?;
        let mut builder = SessionBuilder::new(environment)
            .map_err(|error| anyhow::anyhow!("{error}"))?
            .with_optimization_level(GraphOptimizationLevel::Level1)
            .map_err(|error| anyhow::anyhow!("{error}"))?
            .with_intra_threads(1)
            .map_err(|error| anyhow::anyhow!("{error}"))?;
        let session = builder
            .commit_from_file(&artifact)
            .with_context(|| format!("could not load {}", artifact.display()))?;

        let mut sessions = self
            .sessions
            .lock()
            .map_err(|error| anyhow::anyhow!("session registry poisoned: {error}"))?;
        let mut order = self
            .usage_order
            .lock()
            .map_err(|error| anyhow::anyhow!("session order poisoned: {error}"))?;

        sessions.insert(
            entry.manifest.id.clone(),
            Arc::new(ResidentSession {
                session: Mutex::new(session),
            }),
        );
        order.retain(|id| id != &entry.manifest.id);
        order.push(entry.manifest.id.clone());

        // Evict least-recently-used sessions above the limit.
        while order.len() > MAX_RESIDENT_SESSIONS {
            if let Some(evict) = order.first().cloned() {
                order.remove(0);
                sessions.remove(&evict);
            }
        }
        Ok(())
    }

    /// Drop a session, releasing the model's memory.
    pub fn unload(&self, model_id: &str) -> Result<()> {
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|error| anyhow::anyhow!("session registry poisoned: {error}"))?;
        let mut order = self
            .usage_order
            .lock()
            .map_err(|error| anyhow::anyhow!("session order poisoned: {error}"))?;
        sessions.remove(model_id);
        order.retain(|id| id != model_id);
        Ok(())
    }

    /// Reload after an artifact was replaced on disk.
    pub fn reload(&self, entry: &RegistryEntry) -> Result<()> {
        self.unload(&entry.manifest.id)?;
        self.load(entry)
    }

    /// Run a single-row inference through the manifest contract.
    pub fn run_inference(&self, entry: &RegistryEntry, inputs: &Json) -> Result<InferenceResult> {
        let started = Instant::now();
        let manifest = &entry.manifest;
        if manifest.format != ArtifactFormat::Onnx {
            bail!(
                "format '{}' is not executable by the native runtime",
                manifest.format.label()
            );
        }
        let features = build_features(manifest, inputs)?;
        let prediction = self.run_rows(manifest, vec![features])?;
        let prediction = prediction
            .into_iter()
            .next()
            .context("no prediction was produced")?;
        Ok(InferenceResult {
            model_id: manifest.id.clone(),
            elapsed_ms: started.elapsed().as_secs_f64() * 1000.0,
            prediction,
            disclaimer: manifest.disclaimer.clone(),
        })
    }

    /// Run a batch of pre-built feature rows and interpret every output.
    pub fn run_rows(&self, manifest: &Manifest, rows: Vec<Vec<f32>>) -> Result<Vec<Prediction>> {
        if rows.is_empty() {
            bail!("no feature rows to score");
        }
        let width = manifest.features.len();
        if width == 0 {
            // A manifest without features (e.g. a placeholder from a
            // broken entry) would otherwise panic on the modulo below;
            // report it honestly instead.
            bail!(
                "model '{}' declares no features; its manifest is incomplete",
                manifest.id
            );
        }
        let flat: Vec<f32> = rows.iter().flat_map(|row| row.iter().copied()).collect();
        if flat.len() % width != 0 {
            bail!("feature rows have inconsistent widths");
        }
        let shape = [rows.len(), width];
        let tensor =
            Tensor::from_array((shape, flat)).context("could not build the input tensor")?;
        let session_handle = self
            .sessions
            .lock()
            .map_err(|error| anyhow::anyhow!("session registry poisoned: {error}"))?
            .get(&manifest.id)
            .cloned();
        let resident = session_handle.with_context(|| {
            format!(
                "model '{}' has no resident session; load it first",
                manifest.id
            )
        })?;
        // Touch the LRU order so actively used models stay resident.
        if let Ok(mut order) = self.usage_order.lock() {
            order.retain(|id| id != &manifest.id);
            order.push(manifest.id.clone());
        }
        {
            let mut session = resident
                .session
                .lock()
                .map_err(|error| anyhow::anyhow!("session lock poisoned: {error}"))?;
            let outputs: SessionOutputs = session
                .run(ort::inputs![tensor])
                .context("ONNX inference failed")?;
            let tensors = collect_raw_tensors(&outputs)?;
            let predictions = interpret_batch(manifest, &tensors)?;
            drop(outputs);
            Ok(predictions)
        }
    }

    fn environment(&self) -> Result<&ort::environment::Environment> {
        if let Some(environment) = self.environment.get() {
            return Ok(environment);
        }
        let library = self
            .runtime_library
            .read()
            .map_err(|error| anyhow::anyhow!("runtime state poisoned: {error}"))?
            .clone();
        let library = match library {
            Some(path) => path,
            None => bail!("{}", runtime_missing_message()),
        };

        if cfg!(target_os = "windows") {
            if let Some(parent) = library.parent() {
                let providers_dll = parent.join("onnxruntime_providers_shared.dll");
                if providers_dll.is_file() {
                    ort::util::preload_dylib(&providers_dll)
                        .context("could not preload onnxruntime_providers_shared.dll")?;
                }
            }
        }

        let environment = ort::init_from(&library)
            .map_err(|error| anyhow::anyhow!("could not load the ONNX Runtime library: {error}"))?
            .with_name("open-pmi")
            .with_telemetry(false)
            .build()
            .context("could not initialize ONNX Runtime")?;
        let _ = self.environment.set(environment);
        Ok(self.environment.get().expect("just set"))
    }
}

/// Result payload of one inference call.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct InferenceResult {
    pub model_id: String,
    pub elapsed_ms: f64,
    pub prediction: Prediction,
    pub disclaimer: Option<String>,
}

/// Pull raw float tensors out of a session output set. Non-float outputs
/// (labels, zipmap entries) are skipped.
fn collect_raw_tensors(outputs: &SessionOutputs<'_>) -> Result<Vec<RawTensor>> {
    let mut tensors = Vec::new();
    for output in outputs.values() {
        match output.try_extract_tensor::<f32>() {
            Ok((shape, data)) => {
                tensors.push(RawTensor {
                    shape: shape.to_vec(),
                    data: data.to_vec(),
                });
            }
            Err(_) => continue,
        }
    }
    if tensors.is_empty() {
        bail!("the model produced no float32 outputs");
    }
    Ok(tensors)
}

/// Platform-specific library file name for the ONNX Runtime.
pub fn runtime_library_file_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    }
}

/// Resolve the platform ONNX Runtime library.
///
/// The repository ships the Windows x64 DLL. For Linux x64 and macOS
/// (ARM64/x64) the library must be provided through `ORT_DYLIB_PATH`,
/// through the packaging pipeline (CI downloads the official artifact
/// per target), or via `python tools/fetch_ort.py` in development.
pub fn resolve_runtime_library(resource_dir: &Path) -> Option<PathBuf> {
    let file_name = runtime_library_file_name();

    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("ORT_DYLIB_PATH") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("runtime").join(file_name));
            candidates.push(parent.join(file_name));
        }
    }
    // The current-directory candidates exist for development, where
    // `cargo tauri dev` runs from the repository root and the fetched
    // library sits in `src-tauri/runtime/`. A packaged build must never
    // load a library from whatever directory it happens to be launched
    // from — that would load attacker-planted native code.
    if cfg!(debug_assertions) {
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("runtime").join(file_name));
            candidates.push(cwd.join("src-tauri").join("runtime").join(file_name));
        }
    }
    candidates.push(resource_dir.join("runtime").join(file_name));

    candidates.into_iter().find(|path| path.is_file())
}

/// Honest message when no library was found on this platform.
pub fn runtime_missing_message() -> String {
    let file_name = runtime_library_file_name();
    format!(
        "no ONNX Runtime library was found for this platform. Expected '{}' via ORT_DYLIB_PATH, \
         bundled resources, or src-tauri/runtime/. On Windows the repository ships onnxruntime.dll; \
         on Linux/macOS fetch the official library with `python tools/fetch_ort.py` or set ORT_DYLIB_PATH.",
        file_name
    )
}
