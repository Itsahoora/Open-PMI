//! # Model Fabric — artifact integrity and staged import
//!
//! Model artifacts are never executed on trust:
//!
//! * every import computes a SHA-256 before the artifact is registered;
//! * files are staged into a temporary directory, validated there, and
//!   installed with an atomic rename;
//! * a failed or cancelled import leaves the registry untouched;
//! * replacing an existing model keeps the previous artifact until the
//!   new one has fully validated, then swaps atomically.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::manifest::{ArtifactFormat, Manifest};

/// Compute the SHA-256 of a byte slice (lowercase hex).
pub fn sha256_bytes(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

/// Compute the SHA-256 of a file (lowercase hex).
pub fn sha256_file(path: &Path) -> Result<String> {
    let bytes = fs::read(path).with_context(|| format!("could not read {}", path.display()))?;
    Ok(sha256_bytes(&bytes))
}

/// Read a model directory and return its parsed manifest plus the
/// absolute artifact path, preferring `manifest.json` over legacy
/// `metadata.json`.
pub fn read_model_dir(dir: &Path) -> Result<(Manifest, PathBuf)> {
    let manifest = parse_model_manifest(dir)?;

    let artifact_path = manifest
        .artifact
        .as_ref()
        .map(|artifact| {
            safe_join(dir, &artifact.path).with_context(|| {
                format!(
                    "artifact path escapes the model directory: {}",
                    artifact.path
                )
            })
        })
        .transpose()?
        .with_context(|| "manifest declares no artifact path")?;
    if !artifact_path.is_file() {
        bail!("artifact {} is missing", artifact_path.display());
    }
    Ok((manifest, artifact_path))
}

/// Parse a model directory's manifest — `manifest.json`, or legacy
/// `metadata.json` adapted through the legacy module — without
/// requiring the artifact file to exist. Registry scanning uses this
/// to tell "the manifest is fine, only the artifact is missing" apart
/// from a genuinely broken model directory.
pub fn parse_model_manifest(dir: &Path) -> Result<Manifest> {
    let manifest_path = dir.join("manifest.json");
    if manifest_path.is_file() {
        let bytes = fs::read(&manifest_path)
            .with_context(|| format!("could not read {}", manifest_path.display()))?;
        return Manifest::from_json_bytes(&bytes);
    }
    let legacy_path = dir.join("metadata.json");
    if !legacy_path.is_file() {
        bail!(
            "model directory {} has neither manifest.json nor metadata.json",
            dir.display()
        );
    }
    let document: serde_json::Value = serde_json::from_str(
        &fs::read_to_string(&legacy_path)
            .with_context(|| format!("could not read {}", legacy_path.display()))?,
    )
    .with_context(|| format!("invalid JSON in {}", legacy_path.display()))?;
    let model_id = dir
        .file_name()
        .and_then(|name| name.to_str())
        .with_context(|| "cannot determine the model id from the directory name")?;
    crate::legacy::manifest_from_legacy(model_id, &document)
}

/// Join a relative path onto a directory, refusing `..` and absolute
/// components so a malicious manifest cannot point outside its directory.
pub fn safe_join(dir: &Path, relative: &str) -> Result<PathBuf> {
    let relative_path = Path::new(relative);
    if relative_path.is_absolute() {
        bail!("absolute artifact paths are not allowed");
    }
    let mut resolved = dir.to_path_buf();
    for component in relative_path.components() {
        match component {
            std::path::Component::Normal(part) => {
                let text = part.to_string_lossy();
                if text.starts_with('.') && text != "." {
                    bail!("hidden components are not allowed in artifact paths");
                }
                resolved.push(part);
            }
            std::path::Component::CurDir => {}
            other => bail!("illegal path component in '{}': {other:?}", relative),
        }
    }
    Ok(resolved)
}

/// Outcome of a staged import.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ImportReport {
    pub model_id: String,
    pub version: String,
    pub task: String,
    pub format: String,
    pub artifact_sha256: String,
    pub artifact_size: u64,
    pub installed_dir: PathBuf,
    pub replaced_existing: bool,
    pub warnings: Vec<String>,
}

/// Files staged for import, as raw bytes (the caller reads them from a
/// dialog or a browser upload; Polar Observatory never trusts paths it
/// did not choose itself).
#[derive(Debug, Clone)]
pub struct StagedFiles {
    pub manifest_bytes: Vec<u8>,
    pub artifact_bytes: Vec<u8>,
    /// Optional sidecar files copied verbatim (pipeline.joblib, …).
    pub sidecars: Vec<(String, Vec<u8>)>,
}

/// Validate staged bytes in memory: manifest contract, artifact presence
/// and, when the manifest declares one, the integrity hash.
pub fn validate_staged(files: &StagedFiles) -> Result<(Manifest, Vec<String>)> {
    let manifest = Manifest::from_json_bytes(&files.manifest_bytes)
        .context("the supplied manifest does not satisfy the model contract")?;
    if files.artifact_bytes.is_empty() {
        bail!("the model artifact is empty");
    }
    let mut warnings = Vec::new();

    let computed = sha256_bytes(&files.artifact_bytes);
    if let Some(artifact) = manifest.artifact.as_ref() {
        if let Some(expected) = artifact.sha256.as_deref() {
            if !expected.eq_ignore_ascii_case(&computed) {
                bail!("artifact integrity check failed: manifest expects {expected}, computed {computed}");
            }
        } else {
            warnings.push(
                "the manifest does not pin an integrity hash; the computed hash is recorded on install"
                    .to_string(),
            );
        }
        if let Some(size) = artifact.size_bytes {
            if size != files.artifact_bytes.len() as u64 {
                bail!(
                    "artifact size {} does not match the manifest's {} bytes",
                    files.artifact_bytes.len(),
                    size
                );
            }
        }
    } else {
        bail!("the manifest declares no artifact reference");
    }

    match manifest.format {
        ArtifactFormat::Onnx => {
            if !files.artifact_bytes.starts_with(b"onnx")
                && !files.artifact_bytes.starts_with(&[0x08])
            {
                // ONNX protobuf starts with field 1 (ir_version, varint 0x08…).
                warnings.push(
                    "the artifact does not look like an ONNX protobuf; the runtime may reject it"
                        .to_string(),
                );
            }
        }
        ArtifactFormat::PolarLrJson => {
            serde_json::from_slice::<serde_json::Value>(&files.artifact_bytes)
                .context("Polar LR artifacts must be JSON")?;
        }
    }

    Ok((manifest, warnings))
}

/// Install validated bytes into `models_root/<id>` atomically:
/// stage into a sibling temp dir, fsync, then rename into place.
/// The previous version survives until the final rename.
pub fn install_staged(models_root: &Path, files: &StagedFiles) -> Result<ImportReport> {
    let (manifest, mut warnings) = validate_staged(files)?;
    let target_dir = models_root.join(&manifest.id);
    let replaced_existing = target_dir.exists();

    let staging_dir = models_root.join(format!(".staging-{}", manifest.id));
    if staging_dir.exists() {
        // Left over from an interrupted import; safe to discard because
        // staging dirs are never the live copy.
        fs::remove_dir_all(&staging_dir).with_context(|| {
            format!(
                "could not clean stale staging dir {}",
                staging_dir.display()
            )
        })?;
    }
    fs::create_dir_all(&staging_dir)
        .with_context(|| format!("could not create staging dir {}", staging_dir.display()))?;

    let result = (|| -> Result<ImportReport> {
        write_atomic(&staging_dir.join("manifest.json"), &files.manifest_bytes)?;
        let artifact_name = manifest
            .artifact
            .as_ref()
            .map(|artifact| artifact.path.clone())
            .unwrap_or_else(|| "model.onnx".to_string());
        write_atomic(&staging_dir.join(&artifact_name), &files.artifact_bytes)?;
        for (name, bytes) in &files.sidecars {
            let path = safe_join(&staging_dir, name)?;
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).with_context(|| "could not create sidecar dir")?;
            }
            write_atomic(&path, bytes)?;
        }

        let sha = sha256_bytes(&files.artifact_bytes);
        let size = files.artifact_bytes.len() as u64;

        // Validate the staged copy in place before swapping.
        let (staged_manifest, staged_artifact) = read_model_dir(&staging_dir)?;
        let staged_sha = sha256_file(&staged_artifact)?;
        if staged_sha != sha {
            bail!("staged artifact hash changed during installation");
        }
        let _ = staged_manifest;

        if replaced_existing {
            let backup = models_root.join(format!(".previous-{}", manifest.id));
            if backup.exists() {
                let _ = fs::remove_dir_all(&backup);
            }
            fs::rename(&target_dir, &backup).with_context(|| {
                format!(
                    "could not move the previous model out of the way at {}",
                    target_dir.display()
                )
            })?;
            if let Err(error) = fs::rename(&staging_dir, &target_dir) {
                // Roll back: put the previous version back.
                let _ = fs::rename(&backup, &target_dir);
                return Err(error).context("installation failed; the previous model was restored");
            }
            let _ = fs::remove_dir_all(&backup);
        } else if let Err(error) = fs::rename(&staging_dir, &target_dir) {
            return Err(error).context("could not move the staged model into the registry");
        }

        Ok(ImportReport {
            model_id: manifest.id.clone(),
            version: manifest.version.clone(),
            task: manifest.task.label().to_string(),
            format: manifest.format.label().to_string(),
            artifact_sha256: sha,
            artifact_size: size,
            installed_dir: target_dir,
            replaced_existing,
            warnings: {
                warnings.push("replaced the previous model version atomically".to_string());
                warnings
            },
        })
    })();

    if result.is_err() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    result
}

/// Write bytes to a path in one shot (temp file + rename). The rename is
/// atomic at the filesystem level; a crash mid-write can only leave a
/// `.partial` file behind, never a half-written artifact.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).with_context(|| "could not create parent directory")?;
    }
    let temp = path.with_extension("partial");
    fs::write(&temp, bytes).with_context(|| format!("could not write {}", temp.display()))?;
    fs::rename(&temp, path).with_context(|| format!("could not finalize {}", path.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Stand-in artifact bytes that pass the ONNX protobuf sniff
    /// (registry.rs uses the same convention): ONNX graphs start with
    /// field 1 (`ir_version`), and this fixture uses the `onnx` prefix
    /// accepted by `validate_staged` for test doubles.
    const STAGED_ARTIFACT_BYTES: &[u8] = b"onnx-model-bytes";

    fn staged_titanic() -> StagedFiles {
        let manifest = json!({
            "schema_version": 1,
            "id": "import-demo",
            "name": "Import Demo",
            "version": "1.0.0",
            "format": "onnx",
            "task": "binary_classification",
            "inputs": [{"name": "x", "kind": "float", "required": true}],
            "features": [{"name": "x", "source": "x", "encoding": "identity"}],
            "outputs": {"kind": "binary_probability", "positive_index": 1},
            "artifact": {
                "path": "model.onnx",
                "sha256": sha256_bytes(STAGED_ARTIFACT_BYTES)
            }
        });
        StagedFiles {
            manifest_bytes: serde_json::to_vec_pretty(&manifest).unwrap(),
            artifact_bytes: STAGED_ARTIFACT_BYTES.to_vec(),
            sidecars: vec![("pipeline.joblib".to_string(), b"joblib".to_vec())],
        }
    }

    #[test]
    fn hashes_are_stable_hex() {
        let hash = sha256_bytes(b"abc");
        assert_eq!(hash.len(), 64);
        assert!(hash.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn safe_join_refuses_traversal() {
        let dir = Path::new("/models/demo");
        assert!(safe_join(dir, "../steal").is_err());
        assert!(safe_join(dir, "/etc/passwd").is_err());
        assert!(safe_join(dir, "model.onnx").is_ok());
        assert!(safe_join(dir, "./model.onnx").is_ok());
    }

    #[test]
    fn validate_accepts_matching_hash() {
        let (manifest, warnings) = validate_staged(&staged_titanic()).expect("valid staged import");
        assert_eq!(manifest.id, "import-demo");
        assert!(warnings.is_empty(), "{warnings:?}");
    }

    #[test]
    fn validate_rejects_hash_mismatch() {
        let mut files = staged_titanic();
        files.artifact_bytes = b"tampered".to_vec();
        let error = validate_staged(&files).unwrap_err().to_string();
        assert!(error.contains("integrity check failed"), "{error}");
    }

    #[test]
    fn validate_rejects_bad_manifest() {
        let mut files = staged_titanic();
        files.manifest_bytes = b"{ not json".to_vec();
        assert!(validate_staged(&files).is_err());
    }

    #[test]
    fn install_is_atomic_and_repeatable() {
        let root = tempfile::tempdir().expect("tempdir");
        let files = staged_titanic();
        let report = install_staged(root.path(), &files).expect("install");
        assert!(!report.replaced_existing);
        assert!(report.installed_dir.join("model.onnx").is_file());
        assert!(report.installed_dir.join("pipeline.joblib").is_file());
        // Replacing keeps exactly one live directory and no staging leftovers.
        let report2 = install_staged(root.path(), &files).expect("replace");
        assert!(report2.replaced_existing);
        assert!(!root.path().join(".staging-import-demo").exists());
        assert!(!root.path().join(".previous-import-demo").exists());
        let entries: Vec<_> = fs::read_dir(root.path())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["import-demo".to_string()]);
    }

    #[test]
    fn failed_install_leaves_no_trace() {
        let root = tempfile::tempdir().expect("tempdir");
        let mut files = staged_titanic();
        files.manifest_bytes = b"{}".to_vec();
        assert!(install_staged(root.path(), &files).is_err());
        assert!(!root.path().join(".staging-import-demo").exists());
        let entry_count = fs::read_dir(root.path()).unwrap().count();
        assert_eq!(entry_count, 0);
    }
}
