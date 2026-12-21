//! # Model Fabric — registry directory scanning and entry states
//!
//! The pure half of the registry: discovering models in the models
//! directory and describing their state. Session lifecycle (ONNX Runtime)
//! lives in the desktop shell; the browser keeps its own equivalent in
//! the browser runtime provider. Both share this contract.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use crate::artifact::{parse_model_manifest, read_model_dir};
use crate::manifest::Manifest;

/// Lifecycle state of one registered model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelStatus {
    /// Discovered; manifest valid; artifact present; not yet loaded.
    Discovered,
    /// Session is resident in memory and can run inference.
    Loaded,
    /// The artifact or manifest failed validation/load.
    Broken,
    /// Manifest parses but the artifact file is missing.
    MissingArtifact,
}

/// One entry of the registry, as exposed to the frontend.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegistryEntry {
    pub manifest: Manifest,
    pub status: ModelStatus,
    /// Absolute path of the model directory (desktop: the directory the
    /// engine joins with the manifest's relative `artifact.path`; never a
    /// models root) or logical origin (browser: "builtin", "imported",
    /// "trained-in-browser").
    pub origin: String,
    /// Artifact file size in bytes, when known.
    pub artifact_size: Option<u64>,
    /// Load error message when status is Broken / MissingArtifact.
    pub error: Option<String>,
    /// True when the entry was adapted from a legacy metadata.json.
    pub legacy: bool,
}

/// Scan a models root for model directories. Invalid directories are
/// reported as Broken entries instead of aborting the scan: one bad
/// model must never hide the healthy ones.
///
/// Every entry's `origin` is the model's **own directory** — the
/// documented contract the desktop engine relies on to resolve
/// `artifact.path` (it joins `origin` + the relative artifact path).
/// Callers used to pass the models *root* as a blanket origin, which
/// made the engine look for `<models_root>/model.onnx` — a path that
/// never exists — so no desktop model could ever be loaded.
pub fn scan_models_root(models_root: &Path) -> Result<Vec<RegistryEntry>> {
    if !models_root.is_dir() {
        return Ok(Vec::new());
    }
    let mut entries = Vec::new();
    let mut directories: Vec<PathBuf> = fs_read_dir_dirs(models_root)?;
    directories.sort();
    for dir in directories {
        let name = dir
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default()
            .to_string();
        // Hidden directories (staging, backups) and the experiments root
        // are not models. Only the exact name is excluded — a model
        // legitimately called "experiments-analysis" must stay visible.
        if name.starts_with('.') || name == "experiments" {
            continue;
        }
        entries.push(read_model_entry(&dir));
    }
    Ok(entries)
}

/// Read one model directory into a registry entry.
///
/// This is the per-directory half of [`scan_models_root`]: the scan walks
/// a models *root* and calls this for every model subdirectory, while the
/// desktop shell's single-model refresh (after training or an import
/// replaced the artifacts) calls it directly on
/// `models_dir/<model_id>`. A model directory holds files, not model
/// subdirectories — scanning it as a models root always finds nothing,
/// which is exactly how a successful retraining used to tombstone the
/// model it had just produced.
pub fn read_model_entry(dir: &Path) -> RegistryEntry {
    let name = dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_string();
    // The origin is always the model's own directory: the desktop
    // engine joins it with the manifest's relative artifact path, so
    // any other value (the models root, a staging root, a label) makes
    // the artifact unresolvable.
    let origin = dir.display().to_string();
    if !dir.is_dir() {
        // Honest tombstone for a model removed from disk after it was
        // registered; the entry stays visible with its error.
        return RegistryEntry {
            manifest: placeholder_manifest(&name),
            status: ModelStatus::Broken,
            origin,
            artifact_size: None,
            error: Some(format!("model directory {} is missing", dir.display())),
            legacy: false,
        };
    }
    match read_model_dir(dir) {
        Ok((manifest, artifact_path)) => {
            let size = std::fs::metadata(&artifact_path).ok().map(|m| m.len());
            RegistryEntry {
                manifest,
                status: ModelStatus::Discovered,
                origin,
                artifact_size: size,
                error: None,
                legacy: !dir.join("manifest.json").is_file(),
            }
        }
        Err(error) => {
            // `read_model_dir` also fails when only the artifact file
            // is missing. The manifest alone still describes the model,
            // so that case is reported as MissingArtifact (the UI can
            // offer a re-download / re-train) instead of Broken.
            match parse_model_manifest(dir) {
                Ok(manifest) if artifact_missing(dir, &manifest).is_some() => RegistryEntry {
                    manifest,
                    status: ModelStatus::MissingArtifact,
                    origin,
                    artifact_size: None,
                    error: Some(format!("{error:#}")),
                    legacy: !dir.join("manifest.json").is_file(),
                },
                // The manifest itself is unusable (or the artifact path
                // is illegal): report a placeholder so the directory
                // stays visible without hiding the healthy models.
                _ => RegistryEntry {
                    manifest: placeholder_manifest(&name),
                    status: ModelStatus::Broken,
                    origin,
                    artifact_size: None,
                    error: Some(format!("{error:#}")),
                    legacy: false,
                },
            }
        }
    }
}

fn artifact_missing(dir: &Path, manifest: &Manifest) -> Option<PathBuf> {
    match manifest.artifact.as_ref() {
        Some(artifact) => {
            // An illegal path is reported as-is (missing): falling back to
            // a raw join would let a crafted manifest probe files outside
            // the model directory.
            let path = crate::artifact::safe_join(dir, &artifact.path)
                .unwrap_or_else(|_| dir.join("<illegal-artifact-path>"));
            if path.is_file() {
                None
            } else {
                Some(path)
            }
        }
        None => Some(dir.join("model.onnx")),
    }
}

fn placeholder_manifest(id: &str) -> Manifest {
    Manifest {
        schema_version: 1,
        id: id.to_string(),
        name: id.to_string(),
        description: String::new(),
        version: "0.0.0".to_string(),
        author: None,
        framework: None,
        format: crate::manifest::ArtifactFormat::Onnx,
        task: crate::manifest::TaskKind::BinaryClassification,
        tags: vec![],
        dataset: None,
        inputs: vec![],
        features: vec![],
        outputs: crate::manifest::OutputSpec::BinaryProbability {
            positive_index: 1,
            threshold: 0.5,
        },
        metrics: None,
        training: None,
        artifact: None,
        runtime: None,
        class_labels: crate::manifest::ClassLabels::default(),
        limitations: None,
        disclaimer: None,
        training_date: None,
    }
}

fn fs_read_dir_dirs(root: &Path) -> Result<Vec<PathBuf>> {
    let read =
        std::fs::read_dir(root).with_context(|| format!("could not list {}", root.display()))?;
    Ok(read
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::artifact::install_staged;
    use serde_json::json;

    fn staged_files(id: &str) -> crate::artifact::StagedFiles {
        let manifest = json!({
            "schema_version": 1,
            "id": id,
            "name": "Scan Demo",
            "version": "1.0.0",
            "format": "onnx",
            "task": "binary_classification",
            "inputs": [{"name": "x", "kind": "float", "required": true}],
            "features": [{"name": "x", "source": "x", "encoding": "identity"}],
            "outputs": {"kind": "binary_probability", "positive_index": 1},
            "artifact": {"path": "model.onnx"}
        });
        crate::artifact::StagedFiles {
            manifest_bytes: serde_json::to_vec(&manifest).unwrap(),
            artifact_bytes: b"onnx-bytes".to_vec(),
            sidecars: vec![],
        }
    }

    #[test]
    fn scan_finds_installed_models_and_ignores_hidden_dirs() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("alpha")).expect("install");
        std::fs::create_dir(root.path().join(".staging-alpha")).unwrap();
        let entries = scan_models_root(root.path()).expect("scan");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].manifest.id, "alpha");
        assert_eq!(entries[0].status, ModelStatus::Discovered);
        assert!(!entries[0].legacy);
        // The engine resolves artifacts as origin + artifact.path, so the
        // origin must be the model's own directory.
        assert_eq!(
            entries[0].origin,
            root.path().join("alpha").display().to_string()
        );
    }

    #[test]
    fn scan_reports_broken_directories_without_hiding_others() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("alpha")).expect("install");
        let broken = root.path().join("broken");
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::write(broken.join("manifest.json"), b"{\"schema_version\": 9}").unwrap();
        let entries = scan_models_root(root.path()).expect("scan");
        assert_eq!(entries.len(), 2);
        let broken_entry = entries.iter().find(|e| e.manifest.id == "broken").unwrap();
        assert_eq!(broken_entry.status, ModelStatus::Broken);
        assert!(broken_entry.error.is_some());
    }

    #[test]
    fn scan_of_missing_root_is_empty() {
        let entries = scan_models_root(Path::new("/does/not/exist")).expect("scan");
        assert!(entries.is_empty());
    }

    #[test]
    fn read_model_entry_reloads_a_single_model_directory() {
        // Regression for the retraining lifecycle: the desktop reload
        // used to scan the model's own directory as a models ROOT. A
        // model directory holds files, not model subdirectories, so the
        // scan found nothing and the healthy entry was replaced with a
        // "model directory is missing" tombstone after every successful
        // training run — the reported "retrained model cannot be loaded".
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("install");
        let model_dir = root.path().join("titanic");
        // The trap, documented: the model dir is not a models root.
        assert!(scan_models_root(&model_dir).expect("scan").is_empty());
        // The single-directory read returns the healthy entry.
        let entry = read_model_entry(&model_dir);
        assert_eq!(entry.manifest.id, "titanic");
        assert_eq!(entry.status, ModelStatus::Discovered);
        assert_eq!(entry.artifact_size, Some(b"onnx-bytes".len() as u64));
        assert!(entry.error.is_none());
        assert!(!entry.legacy);
        // The artifact the engine will resolve (origin + artifact.path)
        // must be the real file in this very directory.
        assert_eq!(
            entry.origin,
            model_dir.display().to_string(),
            "origin must be the model's own directory, not the models root"
        );
        assert!(std::path::Path::new(&entry.origin)
            .join("model.onnx")
            .is_file());
    }

    #[test]
    fn origins_resolve_the_artifact_for_every_entry_state() {
        // Regression for the load-path bug: entries used to carry the
        // models ROOT as their origin, so the engine joined
        // <models_root>/model.onnx — a file that never exists — and every
        // desktop model_load / run_inference failed with "could not
        // load <root>\model.onnx". Every entry state must resolve its
        // declared artifact through origin + artifact.path.
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("install");
        // Healthy entry.
        let healthy = read_model_entry(&root.path().join("titanic"));
        assert!(Path::new(&healthy.origin).join("model.onnx").is_file());
        // Missing-artifact entry: origin still points at the directory.
        std::fs::remove_file(root.path().join("titanic").join("model.onnx")).unwrap();
        let missing = read_model_entry(&root.path().join("titanic"));
        assert_eq!(missing.status, ModelStatus::MissingArtifact);
        assert_eq!(
            missing.origin,
            root.path().join("titanic").display().to_string()
        );
        // Tombstone for a removed directory keeps the (absent) dir path.
        let gone = read_model_entry(&root.path().join("deleted"));
        assert_eq!(
            gone.origin,
            root.path().join("deleted").display().to_string()
        );
        // And a full scan: every entry carries its own directory, and
        // every entry whose artifact is present resolves it.
        install_staged(root.path(), &staged_files("beta")).expect("second install");
        let entries = scan_models_root(root.path()).expect("scan");
        assert_eq!(entries.len(), 2);
        for entry in &entries {
            assert_eq!(
                entry.origin,
                root.path().join(&entry.manifest.id).display().to_string()
            );
            if entry.status != ModelStatus::Discovered {
                continue;
            }
            let artifact = entry.manifest.artifact.as_ref().expect("artifact ref");
            let resolved = crate::artifact::safe_join(Path::new(&entry.origin), &artifact.path)
                .expect("resolvable path");
            assert!(resolved.is_file(), "{} must exist", resolved.display());
        }
        let states: Vec<&str> = entries
            .iter()
            .map(|entry| match entry.status {
                ModelStatus::Discovered => "discovered",
                ModelStatus::MissingArtifact => "missing",
                ModelStatus::Broken => "broken",
                ModelStatus::Loaded => "loaded",
            })
            .collect();
        assert!(
            states.contains(&"missing"),
            "titanic must be MissingArtifact"
        );
        assert!(states.contains(&"discovered"), "beta must be healthy");
    }

    #[test]
    fn read_model_entry_flags_a_missing_artifact() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("install");
        std::fs::remove_file(root.path().join("titanic").join("model.onnx")).unwrap();
        let entry = read_model_entry(&root.path().join("titanic"));
        assert_eq!(entry.manifest.id, "titanic");
        assert_eq!(entry.status, ModelStatus::MissingArtifact);
        assert!(entry.error.is_some());
    }

    #[test]
    fn read_model_entry_reports_broken_directories() {
        let root = tempfile::tempdir().expect("tempdir");
        let dir = root.path().join("broken");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("manifest.json"), b"{\"schema_version\": 9}").unwrap();
        let entry = read_model_entry(&dir);
        assert_eq!(entry.status, ModelStatus::Broken);
        assert!(entry.error.is_some());
    }

    #[test]
    fn read_model_entry_tombstones_removed_directories() {
        let root = tempfile::tempdir().expect("tempdir");
        let entry = read_model_entry(&root.path().join("deleted"));
        assert_eq!(entry.manifest.id, "deleted");
        assert_eq!(entry.status, ModelStatus::Broken);
        assert!(entry
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("missing"));
    }

    #[test]
    fn scan_flags_missing_artifact() {
        let root = tempfile::tempdir().expect("tempdir");
        let dir = root.path().join("half");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::to_vec(&json!({
                "schema_version": 1,
                "id": "half",
                "name": "Half",
                "version": "1.0.0",
                "format": "onnx",
                "task": "binary_classification",
                "inputs": [{"name": "x", "kind": "float", "required": true}],
                "features": [{"name": "x", "source": "x", "encoding": "identity"}],
                "outputs": {"kind": "binary_probability", "positive_index": 1},
                "artifact": {"path": "model.onnx"}
            }))
            .unwrap(),
        )
        .unwrap();
        let entries = scan_models_root(root.path()).expect("scan");
        assert_eq!(entries[0].status, ModelStatus::MissingArtifact);
        assert!(entries[0]
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("missing"));
    }
}
