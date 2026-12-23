//! # Open-PMI — Solaris Noir (application library)
//!
//! A local-first machine-learning laboratory. This library wires the
//! core Model Fabric / Execution Kernel / Experiment Engine into
//! Tauri and is shared by every target:
//!
//! * the desktop binary (`src/main.rs`) calls [`run`],
//! * the Android build enters through the same [`run`] via
//!   `mobile_entry_point`, where the browser runtime provider (ONNX
//!   Runtime Web / WASM) takes over from the native desktop provider.
//!
//! Models live in a writable app-data directory, seeded from bundled
//! resources on first launch (never overwriting user data on updates).
//! The platform ONNX Runtime library is resolved per OS; a Python
//! interpreter is probed (never assumed) for training. The updater
//! plugin is desktop-only and compiled out on mobile.

pub mod commands;
pub mod diagnostics;
pub mod engine;
pub mod python;
pub mod state;
pub mod training;
pub mod updater;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use tauri::Manager;

use open_pmi_core::registry::scan_models_root;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init());

    // The updater links against desktop-only APIs; its dependency is
    // target-gated in Cargo.toml so it is absent from mobile builds.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .setup(|app| {
            let resource_dir = app
                .path()
                .resource_dir()
                .unwrap_or_else(|_| PathBuf::from("resources"));
            let dev_root = find_project_root();
            let app_data_dir = app.path().app_data_dir().ok();

            let models_dir =
                prepare_models_dir(app_data_dir.clone(), &resource_dir, dev_root.as_deref());
            let training_dir = resolve_training_dir(&resource_dir, dev_root.as_deref());
            let data_dir = resolve_data_dir(&resource_dir, dev_root.as_deref());
            let experiments_path = experiments_path_for(app_data_dir.as_deref(), &models_dir);

            let engine = Arc::new(engine::Engine::new());
            if let Some(library) = engine::resolve_runtime_library(&resource_dir) {
                if let Ok(mut slot) = engine.runtime_library.write() {
                    *slot = Some(library);
                }
            }

            let python_command = python::PythonCommand::probe();
            let training_manager = training::TrainingManager::new(python_command.clone());

            let registry = scan_models_root(&models_dir).unwrap_or_default();

            app.manage(AppState {
                registry: RwLock::new(registry),
                models_dir: models_dir.clone(),
                training_dir,
                data_dir,
                experiments_path,
                python_command,
                engine,
                training: training_manager,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::registry_list,
            commands::model_get,
            commands::model_load,
            commands::model_unload,
            commands::model_reload,
            commands::run_inference,
            commands::evaluate_model,
            commands::model_import,
            commands::model_import_preview,
            commands::training_start,
            commands::training_cancel,
            commands::training_list,
            commands::training_clear_finished,
            commands::experiments_list,
            commands::diagnostics,
            commands::read_dataset,
            commands::runtime_capabilities,
            updater::check_channel_update,
            updater::install_channel_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open-PMI Solaris Noir");
}

/// The experiments store lives beside the models directory so both share
/// the same app-data root and survive updates together.
fn experiments_path_for(app_data_dir: Option<&Path>, models_dir: &Path) -> PathBuf {
    match app_data_dir {
        Some(dir) => dir.join("experiments").join("experiments.jsonl"),
        None => models_dir
            .parent()
            .unwrap_or(models_dir)
            .join("experiments")
            .join("experiments.jsonl"),
    }
}

/// Locate the repository root in development (markers: data/titanic.csv).
///
/// Only meaningful for dev builds: a packaged app walking up from its
/// install directory could otherwise mistake any user-writable ancestor
/// directory that happens to contain `data/titanic.csv` for the project
/// root and seed models/training scripts/data from it. Release builds
/// only ever use the bundled resources.
fn find_project_root() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let mut starts = Vec::new();
    if let Ok(current_dir) = std::env::current_dir() {
        starts.push(current_dir);
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(parent) = executable.parent() {
            starts.push(parent.to_path_buf());
        }
    }
    for start in starts {
        for ancestor in start.ancestors() {
            if ancestor.join("data").join("titanic.csv").exists() {
                return Some(ancestor.to_path_buf());
            }
        }
    }
    None
}

/// Seed the writable models directory from bundled resources on first
/// launch. Existing installations are never overwritten — an update must
/// preserve user-trained and imported models — but an *incomplete*
/// seed (a crash mid-copy, a deleted `model.onnx`) is repaired so a
/// model never stays missing for its whole installation life.
///
/// The packaged bundle ships the baseline models from `public/models`
/// (tracked in git with their artifacts), so a fresh checkout or a
/// build without `npm run train:all` still has loadable models on the
/// very first launch.
fn prepare_models_dir(
    app_data_dir: Option<PathBuf>,
    resource_dir: &Path,
    dev_root: Option<&Path>,
) -> PathBuf {
    let resource_models = resource_dir.join("models");
    let target = app_data_dir
        .map(|dir| dir.join("models"))
        .unwrap_or_else(|| resource_models.clone());

    if fs::create_dir_all(&target).is_err() {
        eprintln!(
            "Could not create writable model directory {}; falling back to bundled resources",
            target.display()
        );
        return resource_models;
    }

    let mut sources = vec![resource_models.clone()];
    if let Some(root) = dev_root {
        // Development checkouts: `public/models` always carries the
        // committed artifacts, while `src-tauri/models` only has them
        // after `npm run train:all` (its *.onnx files are gitignored).
        sources.push(root.join("public").join("models"));
        sources.push(root.join("src-tauri").join("models"));
    }

    // Seed any baseline model that is not yet installed.
    for source in &sources {
        let Ok(entries) = fs::read_dir(source) else {
            continue;
        };
        for entry in entries.filter_map(|entry| entry.ok()) {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let source_has_pair = path.join("model.onnx").is_file()
                && (path.join("manifest.json").is_file() || path.join("metadata.json").is_file());
            if !source_has_pair {
                continue;
            }
            let destination = target.join(name);
            // Never clobber a complete installation — user-trained and
            // imported models are sacred. An *incomplete* destination
            // (no model.onnx) cannot be a working model, so the baseline
            // is seeded over it: without that repair, one interrupted
            // first launch would leave the model missing forever. Only
            // files that are actually missing are copied — an existing
            // manifest/metadata is the user's (possibly retrained)
            // version and is never overwritten, and each file lands via
            // the atomic writer so an interrupted repair leaves no
            // half-written artifact behind.
            let destination_complete = destination.join("model.onnx").is_file()
                && (destination.join("manifest.json").is_file()
                    || destination.join("metadata.json").is_file());
            if destination_complete {
                continue;
            }
            if fs::create_dir_all(&destination).is_err() {
                continue;
            }
            for file_name in [
                "model.onnx",
                "manifest.json",
                "metadata.json",
                "pipeline.joblib",
            ] {
                let from = path.join(file_name);
                let to = destination.join(file_name);
                if !from.is_file() || to.is_file() {
                    continue;
                }
                match fs::read(&from) {
                    Ok(bytes) => {
                        if let Err(error) = open_pmi_core::write_atomic(&to, &bytes) {
                            eprintln!(
                                "could not seed {} into {}: {error}",
                                from.display(),
                                to.display()
                            );
                        }
                    }
                    Err(error) => {
                        eprintln!("could not read {}: {error}", from.display());
                    }
                }
            }
        }
    }

    target
}

fn resolve_training_dir(resource_dir: &Path, dev_root: Option<&Path>) -> PathBuf {
    let bundled = resource_dir.join("training");
    if bundled.join("train_titanic.py").is_file() {
        return bundled;
    }
    dev_root
        .map(|root| root.join("python").join("training"))
        .unwrap_or(bundled)
}

fn resolve_data_dir(resource_dir: &Path, dev_root: Option<&Path>) -> PathBuf {
    let bundled = resource_dir.join("data");
    if bundled.join("titanic.csv").is_file() {
        return bundled;
    }
    dev_root.map(|root| root.join("data")).unwrap_or(bundled)
}
