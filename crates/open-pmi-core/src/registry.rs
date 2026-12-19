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
    /// Absolute path of the model directory (desktop) or logical origin
    /// (browser: "builtin", "imported", "trained-in-browser").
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
pub fn scan_models_root(models_root: &Path, origin: &str) -> Result<Vec<RegistryEntry>> {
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
        if name.starts_with('.') || name.starts_with("experiments") {
            continue;
        }
        let entry = match read_model_dir(&dir) {
            Ok((manifest, artifact_path)) => {
                let size = std::fs::metadata(&artifact_path).ok().map(|m| m.len());
                RegistryEntry {
                    manifest,
                    status: ModelStatus::Discovered,
                    origin: origin.to_string(),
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
                match parse_model_manifest(&dir) {
                    Ok(manifest) if artifact_missing(&dir, &manifest).is_some() => RegistryEntry {
                        manifest,
                        status: ModelStatus::MissingArtifact,
                        origin: origin.to_string(),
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
                        origin: origin.to_string(),
                        artifact_size: None,
                        error: Some(format!("{error:#}")),
                        legacy: false,
                    },
                }
            }
        };
        entries.push(entry);
    }
    Ok(entries)
}

fn artifact_missing(dir: &Path, manifest: &Manifest) -> Option<PathBuf> {
    match manifest.artifact.as_ref() {
        Some(artifact) => {
            let path = crate::artifact::safe_join(dir, &artifact.path)
                .ok()
                .unwrap_or_else(|| dir.join(&artifact.path));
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
        let entries = scan_models_root(root.path(), "test").expect("scan");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].manifest.id, "alpha");
        assert_eq!(entries[0].status, ModelStatus::Discovered);
        assert!(!entries[0].legacy);
    }

    #[test]
    fn scan_reports_broken_directories_without_hiding_others() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("alpha")).expect("install");
        let broken = root.path().join("broken");
        std::fs::create_dir_all(&broken).unwrap();
        std::fs::write(broken.join("manifest.json"), b"{\"schema_version\": 9}").unwrap();
        let entries = scan_models_root(root.path(), "test").expect("scan");
        assert_eq!(entries.len(), 2);
        let broken_entry = entries.iter().find(|e| e.manifest.id == "broken").unwrap();
        assert_eq!(broken_entry.status, ModelStatus::Broken);
        assert!(broken_entry.error.is_some());
    }

    #[test]
    fn scan_of_missing_root_is_empty() {
        let entries = scan_models_root(Path::new("/does/not/exist"), "test").expect("scan");
        assert!(entries.is_empty());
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
        let entries = scan_models_root(root.path(), "test").expect("scan");
        assert_eq!(entries[0].status, ModelStatus::MissingArtifact);
        assert!(entries[0]
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("missing"));
    }
}
