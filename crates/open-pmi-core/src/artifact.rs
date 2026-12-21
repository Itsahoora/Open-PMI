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

/// Compute the SHA-256 of a file (lowercase hex). Streams in 1 MiB
/// chunks so hashing a large model does not load it fully into memory.
pub fn sha256_file(path: &Path) -> Result<String> {
    use std::io::Read;
    let file =
        fs::File::open(path).with_context(|| format!("could not read {}", path.display()))?;
    let mut reader = std::io::BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 1024 * 1024];
    loop {
        let read = reader
            .read(&mut buffer)
            .with_context(|| format!("could not read {}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    Ok(hex)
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
            // ONNX protobufs start with field 1 (ir_version): a leading
            // 0x08 varint byte. Anything else is probably not a model.
            if !files.artifact_bytes.starts_with(&[0x08]) {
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
///
/// The staging directory name is unique per install: the training
/// manager stages into `.staging-<model_id>-training`, and two imports
/// racing for the same id must never share (and thereby destroy) one
/// staging directory.
pub fn install_staged(models_root: &Path, files: &StagedFiles) -> Result<ImportReport> {
    let (manifest, mut warnings) = validate_staged(files)?;
    let target_dir = models_root.join(&manifest.id);

    let staging_dir = models_root.join(format!(
        ".staging-{}-import-{}",
        manifest.id,
        staging_token()
    ));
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
        let (_, staged_artifact) = read_model_dir(&staging_dir)?;
        let staged_sha = sha256_file(&staged_artifact)?;
        if staged_sha != sha {
            bail!("staged artifact hash changed during installation");
        }

        let replaced_existing = swap_into_place(models_root, &staging_dir, &manifest.id)?;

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

/// Write bytes to a path in one shot: a uniquely named temp file, an
/// fsync (so a crash cannot leave a zero-length renamed file on
/// filesystems with delayed allocation), then the atomic rename. A
/// crash mid-write can only leave a `.partial-*` file behind, never a
/// half-written artifact, and the unique name keeps concurrent writers
/// from clobbering each other's temp files.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).with_context(|| "could not create parent directory")?;
    }
    let temp = path.with_extension(format!("partial-{}", staging_token()));
    {
        let mut file = fs::File::create(&temp)
            .with_context(|| format!("could not write {}", temp.display()))?;
        file.write_all(bytes)
            .with_context(|| format!("could not write {}", temp.display()))?;
        // Flush the OS buffer before the rename makes the bytes visible
        // under the final name.
        file.sync_all()
            .with_context(|| format!("could not flush {}", temp.display()))?;
    }
    fs::rename(&temp, path).with_context(|| format!("could not finalize {}", path.display()))?;
    Ok(())
}

/// A short unique token for staging/temp names: process id plus a
/// monotonic counter, so concurrent operations in one process (and
/// operations from different processes) never collide.
fn staging_token() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed) + 1;
    format!("{}-{count}", std::process::id())
}

/**
 * Moves a fully validated `staged_dir` onto `models_root/<model_id>`.
 *
 * The previous version (if any) is moved aside first and restored if the
 * swap cannot complete, so a partially installed model can never replace
 * a working one. Backup directories are removed once the swap has
 * succeeded.
 *
 * The restore itself is hardened: if the rollback rename fails (a file
 * lock on Windows, an indexed file, an antivirus scan), the backup is
 * copied back file-by-file. Without that fallback the previous model
 * could remain stranded in the hidden `.previous-<id>` directory —
 * invisible to the registry — which is exactly the "my model
 * disappeared after training" failure mode.
 *
 * Returns whether an existing model was replaced.
 */
fn swap_into_place(models_root: &Path, staged_dir: &Path, model_id: &str) -> Result<bool> {
    let target_dir = models_root.join(model_id);
    let replaced_existing = target_dir.exists();
    if replaced_existing {
        let backup = models_root.join(format!(".previous-{model_id}"));
        if backup.exists() {
            let _ = fs::remove_dir_all(&backup);
        }
        fs::rename(&target_dir, &backup).with_context(|| {
            format!(
                "could not move the previous model out of the way at {}",
                target_dir.display()
            )
        })?;
        if let Err(error) = fs::rename(staged_dir, &target_dir) {
            // Roll back: put the previous version back. If the rollback
            // rename itself fails (locked files on Windows, an indexed
            // directory, …) fall back to a file-by-file copy so the
            // previous model never disappears.
            if let Err(restore_error) = restore_backup(&backup, &target_dir) {
                eprintln!(
                    "could not restore the previous model from {} to {}: {restore_error:#}",
                    backup.display(),
                    target_dir.display()
                );
                return Err(error).context(
                    "installation failed and the previous model could not be restored automatically; \
                     it is preserved in the hidden .previous directory",
                );
            }
            return Err(error).context("installation failed; the previous model was restored");
        }
        if let Err(cleanup_error) = fs::remove_dir_all(&backup) {
            // The backup is hidden from the registry (dot-prefixed); a
            // failed cleanup is noise, not data loss — but report it.
            eprintln!(
                "could not remove the old backup {}: {cleanup_error}",
                backup.display()
            );
        }
    } else if let Err(error) = fs::rename(staged_dir, &target_dir) {
        return Err(error).context("could not move the staged model into the registry");
    }
    Ok(replaced_existing)
}

/// Put the previous version back after a failed swap: rename when
/// possible, copy every file back when the rename is refused.
fn restore_backup(backup: &Path, target: &Path) -> Result<()> {
    if fs::rename(backup, target).is_ok() {
        return Ok(());
    }
    // Rename refused (locked file, non-empty target, cross-device …):
    // restore by copy so the model stays visible in the registry.
    copy_dir_recursive(backup, target).with_context(|| {
        format!(
            "could not restore {} from {}",
            target.display(),
            backup.display()
        )
    })
}

fn copy_dir_recursive(source: &Path, target: &Path) -> Result<()> {
    fs::create_dir_all(target).with_context(|| format!("could not create {}", target.display()))?;
    for entry in fs::read_dir(source)
        .with_context(|| format!("could not list {}", source.display()))?
        .filter_map(|entry| entry.ok())
    {
        let entry_path = entry.path();
        let destination = target.join(entry.file_name());
        if entry_path.is_dir() {
            copy_dir_recursive(&entry_path, &destination)?;
        } else {
            fs::copy(&entry_path, &destination).with_context(|| {
                format!(
                    "could not copy {} to {}",
                    entry_path.display(),
                    destination.display()
                )
            })?;
        }
    }
    Ok(())
}

/// Validate a freshly trained model directory and install it onto
/// `models_root/<model_id>` atomically.
///
/// The desktop training manager runs the Python pipelines with
/// `--output-dir <models_root>/.staging-<model_id>`, so a training run
/// never writes into the live model directory. This function is the gate
/// between a finished training process and registration:
///
/// * the staged manifest must parse and the artifact must exist,
/// * the model must keep its stable identity (`manifest.id` unchanged),
/// * a declared integrity hash and size must match the actual file,
/// * only then is the previous model swapped out — with rollback if the
///   swap itself fails.
///
/// Any validation failure leaves the previously installed model
/// untouched.
pub fn promote_trained_dir(models_root: &Path, staged_dir: &Path, model_id: &str) -> Result<()> {
    let (manifest, artifact) = read_model_dir(staged_dir)
        .with_context(|| format!("the trained output for '{model_id}' did not validate"))?;
    if manifest.id != model_id {
        bail!(
            "retraining must preserve the model identity: expected '{model_id}', the trained manifest declares '{}'",
            manifest.id
        );
    }
    let artifact_spec = manifest
        .artifact
        .as_ref()
        .with_context(|| "the trained manifest declares no artifact reference")?;
    if let Some(expected) = artifact_spec.sha256.as_deref() {
        let actual = sha256_file(&artifact)?;
        if !actual.eq_ignore_ascii_case(expected) {
            bail!(
                "trained artifact integrity check failed for '{model_id}': expected {expected}, found {actual}"
            );
        }
    }
    if let Some(expected) = artifact_spec.size_bytes {
        let actual = fs::metadata(&artifact)
            .with_context(|| format!("could not stat the trained artifact {}", artifact.display()))?
            .len();
        if actual != expected {
            bail!("trained artifact size {actual} does not match the manifest's {expected} bytes");
        }
    }
    swap_into_place(models_root, staged_dir, model_id).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Stand-in artifact bytes that pass the ONNX protobuf sniff: real
    /// ONNX graphs start with field 1 (`ir_version`), i.e. a leading
    /// 0x08 varint byte. The rest of the fixture is arbitrary padding.
    const STAGED_ARTIFACT_BYTES: &[u8] = b"\x08\x04onnx-test-model-bytes";

    fn staged_files(id: &str) -> StagedFiles {
        let manifest = json!({
            "schema_version": 1,
            "id": id,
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

    fn staged_titanic() -> StagedFiles {
        staged_files("import-demo")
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

    /// A staged training layout exactly as the desktop Training Manager
    /// builds it: `<staging-root>/<model_id>/` with fresh artifacts and a
    /// manifest pinning the new artifact's hash.
    fn write_trained_dir(
        staging_root: &Path,
        model_id: &str,
        artifact: &[u8],
        version: &str,
    ) -> PathBuf {
        let dir = staging_root.join(model_id);
        fs::create_dir_all(&dir).unwrap();
        let manifest = json!({
            "schema_version": 1,
            "id": model_id,
            "name": "Trained Model",
            "version": version,
            "format": "onnx",
            "task": "binary_classification",
            "inputs": [{"name": "x", "kind": "float", "required": true}],
            "features": [{"name": "x", "source": "x", "encoding": "identity"}],
            "outputs": {"kind": "binary_probability", "positive_index": 1},
            "artifact": {
                "path": "model.onnx",
                "sha256": sha256_bytes(artifact),
                "size_bytes": artifact.len()
            }
        });
        fs::write(
            dir.join("manifest.json"),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        fs::write(dir.join("model.onnx"), artifact).unwrap();
        dir
    }

    #[test]
    fn failed_swap_restores_the_previous_model() {
        // The rename of the staged directory can fail halfway (an open
        // file handle on Windows, a vanished staging directory). The
        // previous model must still be loadable afterwards — never
        // stranded in the hidden .previous-<id> backup.
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let live = root.path().join("titanic").join("model.onnx");
        let before = fs::read(&live).unwrap();

        // A staged directory that does not exist: the second rename of
        // the swap fails, the rollback must put the previous model back.
        let absent = root.path().join(".staging-titanic").join("absent");
        let result = swap_into_place(root.path(), &absent, "titanic");
        assert!(result.is_err(), "a vanished staged dir must fail the swap");

        assert_eq!(fs::read(&live).unwrap(), before, "previous model intact");
        assert!(
            read_model_dir(&root.path().join("titanic")).is_ok(),
            "previous model still validates"
        );
        assert!(
            !root.path().join(".previous-titanic").exists(),
            "no hidden backup may keep the model hostage"
        );
    }

    #[test]
    fn restore_backup_falls_back_to_a_copy_when_rename_fails() {
        // When the rollback rename itself is refused (locked files,
        // a non-empty leftover target), the backup is copied back so
        // the model stays discoverable instead of disappearing.
        let root = tempfile::tempdir().expect("tempdir");
        let backup = root.path().join(".previous-titanic");
        fs::create_dir_all(&backup).unwrap();
        fs::write(backup.join("model.onnx"), b"previous-onnx").unwrap();
        fs::write(backup.join("manifest.json"), b"{}").unwrap();

        // A non-empty leftover target refuses a directory rename on
        // every platform, forcing the copy-based restore.
        let target = root.path().join("titanic");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("leftover.txt"), b"partial junk").unwrap();

        restore_backup(&backup, &target).expect("copy restore");
        assert!(target.join("model.onnx").is_file());
        assert_eq!(
            fs::read(target.join("model.onnx")).unwrap(),
            b"previous-onnx"
        );
    }

    #[test]
    fn promote_installs_a_valid_trained_model_atomically() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let live = root.path().join("titanic").join("model.onnx");
        let old = fs::read(&live).unwrap();

        let staging_root = root.path().join(".staging-titanic");
        let staged = write_trained_dir(&staging_root, "titanic", b"freshly-trained-onnx", "1.3.0");
        promote_trained_dir(root.path(), &staged, "titanic").expect("promote");

        // The live directory now holds the trained artifact, and the
        // backup from the swap is gone.
        let fresh = fs::read(&live).unwrap();
        assert_eq!(fresh, b"freshly-trained-onnx");
        assert_ne!(fresh, old);
        assert!(!root.path().join(".previous-titanic").exists());
    }

    #[test]
    fn promote_replaces_repeatedly_and_stays_discoverable() {
        // Repeated retraining: every promote swaps cleanly and a fresh
        // registry scan (the application-restart path) finds exactly one
        // healthy entry carrying the newest manifest.
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let staging_root = root.path().join(".staging-titanic");

        for (index, bytes) in [b"retrained-once".as_slice(), b"retrained-twice".as_slice()]
            .iter()
            .enumerate()
        {
            let staged = write_trained_dir(
                &staging_root,
                "titanic",
                bytes,
                &format!("1.{}.0", index + 3),
            );
            promote_trained_dir(root.path(), &staged, "titanic").expect("promote");
        }

        assert_eq!(
            fs::read(root.path().join("titanic").join("model.onnx")).unwrap(),
            b"retrained-twice"
        );
        let entries = crate::registry::scan_models_root(root.path()).expect("scan");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].manifest.id, "titanic");
        assert_eq!(entries[0].manifest.version, "1.4.0");
        assert_eq!(entries[0].status, crate::registry::ModelStatus::Discovered);
    }

    #[test]
    fn promote_rejects_a_hash_mismatch_without_touching_the_live_model() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let live = root.path().join("titanic").join("model.onnx");
        let before = fs::read(&live).unwrap();

        let staging_root = root.path().join(".staging-titanic");
        let staged = write_trained_dir(&staging_root, "titanic", b"freshly-trained-onnx", "1.3.0");
        // Tamper: the manifest now pins the hash of different bytes.
        fs::write(staged.join("model.onnx"), b"tampered-bytes").unwrap();

        let error = promote_trained_dir(root.path(), &staged, "titanic")
            .expect_err("tampered staging must be rejected");
        assert!(error.to_string().contains("integrity"), "{error}");
        // The previously working model is untouched and still loadable.
        assert_eq!(fs::read(&live).unwrap(), before);
        assert!(read_model_dir(&root.path().join("titanic")).is_ok());
    }

    #[test]
    fn promote_rejects_identity_drift_without_touching_the_live_model() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let staging_root = root.path().join(".staging-titanic");
        // The staged directory claims a different model id than the one
        // being retrained.
        let staged = write_trained_dir(&staging_root, "titanic-v2", b"onnx-bytes", "1.3.0");
        let error = promote_trained_dir(root.path(), &staged, "titanic")
            .expect_err("identity drift must be rejected");
        assert!(error.to_string().contains("identity"), "{error}");
        assert!(read_model_dir(&root.path().join("titanic")).is_ok());
    }

    #[test]
    fn promote_rejects_a_missing_artifact_without_touching_the_live_model() {
        let root = tempfile::tempdir().expect("tempdir");
        install_staged(root.path(), &staged_files("titanic")).expect("bundled baseline");
        let staging_root = root.path().join(".staging-titanic");
        let staged = write_trained_dir(&staging_root, "titanic", b"onnx-bytes", "1.3.0");
        fs::remove_file(staged.join("model.onnx")).unwrap();
        assert!(promote_trained_dir(root.path(), &staged, "titanic").is_err());
        assert!(read_model_dir(&root.path().join("titanic")).is_ok());
    }

    #[test]
    fn promote_fails_clearly_when_the_staged_directory_is_missing() {
        let root = tempfile::tempdir().expect("tempdir");
        let absent = root.path().join(".staging-titanic").join("titanic");
        assert!(promote_trained_dir(root.path(), &absent, "titanic").is_err());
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
