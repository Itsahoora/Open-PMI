//! # Experiment Engine (desktop) — training job manager
//!
//! A single-worker job queue that spawns the real Python training
//! pipelines:
//!
//! * jobs stream their actual stdout to the frontend as events,
//! * progress is parsed from explicit `[polar:progress]` lines the
//!   scripts emit — never invented,
//! * cancellation kills the process of the running job and marks queued
//!   jobs as cancelled without starting them,
//! * successful runs are validated, then recorded in the experiment
//!   store with their real metrics and lineage.

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use tauri::{Emitter, Manager};

use open_pmi_core::experiments::{
    generate_run_id, ExperimentRecord, ExperimentStatus, ExperimentStore, LineageNode,
};

/// Progress lines the Python scripts emit:
/// `[polar:progress] {"step": "train", "percent": 60}`
const PROGRESS_PREFIX: &str = "[polar:progress] ";

/// Tail length kept for logs and the experiment record.
const LOG_TAIL_LINES: usize = 40;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Queued,
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

/// Description of one training job as the frontend sees it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct JobSnapshot {
    pub id: String,
    pub model_id: String,
    pub script: String,
    pub status: JobStatus,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub duration_ms: Option<u64>,
    pub exit_code: Option<i32>,
    pub progress_percent: Option<u8>,
    pub progress_step: Option<String>,
    pub log_tail: Vec<String>,
    pub error: Option<String>,
}

/// Serializable training request. `model_id` names the output directory
/// under the models root and identifies the registry entry to reload.
#[derive(Debug, Clone, Deserialize)]
pub struct TrainingSpec {
    pub model_id: String,
    pub script: String,
    pub dataset: String,
}

/// The dataset files the desktop training pipeline is allowed to read.
/// Mirrors the allowlist of the `read_dataset` command so a spec cannot
/// reference files outside the bundled data directory.
pub const ALLOWED_DATASETS: [&str; 4] = [
    "titanic.csv",
    "diabetes.csv",
    "iris-setosa.csv",
    "wine-class.csv",
];

impl TrainingSpec {
    /// Validate a spec from the webview before anything is joined onto a
    /// filesystem path. `script` and `dataset` arrive as arbitrary
    /// strings: without this check `../../evil.py` executes arbitrary
    /// Python and `../..` in a model id reads outside the models root.
    pub fn validate(&self, training_dir: &std::path::Path) -> Result<(), anyhow::Error> {
        if !open_pmi_core::is_valid_model_id(&self.model_id) {
            bail!(
                "model_id '{}' is not a lowercase [a-z0-9-] slug",
                self.model_id
            );
        }
        // The script must be a single plain file name inside training_dir.
        let script = self.script.trim();
        if script.is_empty()
            || script.len() > 128
            || script.contains('/')
            || script.contains('\\')
            || script.contains("..")
            || script.starts_with('.')
        {
            bail!("training script '{script}' is not a plain file name");
        }
        if !training_dir.join(script).is_file() {
            bail!(
                "training script '{script}' does not exist in {}",
                training_dir.display()
            );
        }
        if !ALLOWED_DATASETS.contains(&self.dataset.as_str()) {
            bail!(
                "dataset '{}' is not one of the bundled datasets: {}",
                self.dataset,
                ALLOWED_DATASETS.join(", ")
            );
        }
        Ok(())
    }
}

/// Internal mutable state per job.
struct JobInner {
    id: String,
    model_id: String,
    script: String,
    dataset_file: String,
    status: JobStatus,
    started_at: Option<String>,
    ended_at: Option<String>,
    duration_ms: Option<u64>,
    exit_code: Option<i32>,
    progress_percent: Option<u8>,
    progress_step: Option<String>,
    log_tail: Vec<String>,
    error: Option<String>,
    /// Handle used to kill the running process on cancellation.
    child: Option<Arc<Mutex<Child>>>,
}

/// A single-worker queue: `slot.0` is true while a job runs.
type QueueSlot = Arc<(Mutex<bool>, Condvar)>;

pub struct TrainingManager {
    jobs: Mutex<Vec<Arc<Mutex<JobInner>>>>,
    slot: QueueSlot,
    python_command: Option<crate::python::PythonCommand>,
}

impl TrainingManager {
    pub fn new(python_command: Option<crate::python::PythonCommand>) -> Self {
        Self {
            jobs: Mutex::new(Vec::new()),
            slot: Arc::new((Mutex::new(false), Condvar::new())),
            python_command,
        }
    }

    pub fn python_available(&self) -> bool {
        self.python_command.is_some()
    }

    pub fn python_description(&self) -> Option<String> {
        self.python_command
            .as_ref()
            .map(|command| command.description.clone())
    }

    /// Enqueue a training job. Live updates arrive via the
    /// `training://update`, `training://progress` and `training://log`
    /// events. Returns the job id.
    pub fn enqueue(&self, app: &tauri::AppHandle, spec: TrainingSpec) -> Result<String> {
        if self.python_command.is_none() {
            bail!(
                "no Python interpreter was detected at startup; install Python 3.10+ with the \
                 training dependencies (python/requirements.txt) or set OPEN_PMI_PYTHON"
            );
        }
        // Reject unsafe or dangling specs before a job exists.
        spec.validate(&app.state::<crate::state::AppState>().training_dir)?;
        let id = generate_run_id("job");
        let job = Arc::new(Mutex::new(JobInner {
            id: id.clone(),
            model_id: spec.model_id,
            script: spec.script,
            dataset_file: spec.dataset,
            status: JobStatus::Queued,
            started_at: None,
            ended_at: None,
            duration_ms: None,
            exit_code: None,
            progress_percent: None,
            progress_step: None,
            log_tail: Vec::new(),
            error: None,
            child: None,
        }));
        self.jobs
            .lock()
            .map_err(|e| anyhow::anyhow!("job queue poisoned: {e}"))?
            .push(job.clone());

        let app_handle = app.clone();
        let slot = self.slot.clone();
        std::thread::spawn(move || {
            run_job(app_handle, job, slot);
        });
        Ok(id)
    }

    /// Cancel a queued or running job. Idempotent for terminal jobs.
    pub fn cancel(&self, job_id: &str) -> Result<bool> {
        let jobs = self
            .jobs
            .lock()
            .map_err(|e| anyhow::anyhow!("job queue poisoned: {e}"))?;
        for job in jobs.iter() {
            let mut inner = job
                .lock()
                .map_err(|e| anyhow::anyhow!("job poisoned: {e}"))?;
            if inner.id != job_id {
                continue;
            }
            match inner.status {
                JobStatus::Queued => {
                    inner.status = JobStatus::Cancelled;
                    inner.ended_at = Some(now_iso());
                    inner.error = Some("cancelled before starting".to_string());
                    return Ok(true);
                }
                JobStatus::Running => {
                    if let Some(child_arc) = inner.child.as_ref() {
                        if let Ok(mut child) = child_arc.lock() {
                            let _ = child.kill();
                        }
                    }
                    inner.status = JobStatus::Cancelled;
                    inner.ended_at = Some(now_iso());
                    return Ok(true);
                }
                _ => return Ok(false),
            }
        }
        Ok(false)
    }

    /// Snapshots of all jobs, newest first.
    pub fn list(&self) -> Result<Vec<JobSnapshot>> {
        let jobs = self
            .jobs
            .lock()
            .map_err(|e| anyhow::anyhow!("job queue poisoned: {e}"))?;
        let mut snapshots = Vec::new();
        for job in jobs.iter() {
            let inner = job
                .lock()
                .map_err(|e| anyhow::anyhow!("job poisoned: {e}"))?;
            snapshots.push(snapshot_of(&inner));
        }
        Ok(snapshots)
    }

    /// Remove terminal jobs from the live list. Durable history lives in
    /// the experiment store; this only clears the queue view.
    pub fn clear_finished(&self) -> Result<()> {
        let mut jobs = self
            .jobs
            .lock()
            .map_err(|e| anyhow::anyhow!("job queue poisoned: {e}"))?;
        jobs.retain(|job| {
            job.lock()
                .map(|inner| matches!(inner.status, JobStatus::Queued | JobStatus::Running))
                .unwrap_or(false)
        });
        Ok(())
    }
}

fn snapshot_of(inner: &JobInner) -> JobSnapshot {
    JobSnapshot {
        id: inner.id.clone(),
        model_id: inner.model_id.clone(),
        script: inner.script.clone(),
        status: inner.status,
        started_at: inner.started_at.clone(),
        ended_at: inner.ended_at.clone(),
        duration_ms: inner.duration_ms,
        exit_code: inner.exit_code,
        progress_percent: inner.progress_percent,
        progress_step: inner.progress_step.clone(),
        log_tail: inner.log_tail.clone(),
        error: inner.error.clone(),
    }
}

/// Run one job to completion, honoring the single-worker slot.
fn run_job(app: tauri::AppHandle, job: Arc<Mutex<JobInner>>, slot: QueueSlot) {
    // Wait for the worker slot.
    {
        let mut guard = match slot.0.lock() {
            Ok(guard) => guard,
            Err(error) => {
                eprintln!("queue lock poisoned: {error}");
                return;
            }
        };
        while *guard {
            guard = match slot.1.wait(guard) {
                Ok(guard) => guard,
                Err(error) => {
                    eprintln!("queue wait failed: {error}");
                    return;
                }
            }
        }
        *guard = true;
    }
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run_job_inner(&app, job.clone())
    }))
    .unwrap_or_else(|panic| Err(anyhow::anyhow!("training worker panicked: {panic:?}")));
    // Release the slot.
    if let Ok(mut guard) = slot.0.lock() {
        *guard = false;
        slot.1.notify_one();
    }
    if let Err(error) = result {
        let (model_id, job_id) = {
            let inner = job
                .lock()
                .map(|inner| (inner.model_id.clone(), inner.id.clone()))
                .ok();
            match inner {
                Some(pair) => pair,
                None => return,
            }
        };
        eprintln!("training job failed: {error:#}");
        // A job whose worker returned an error must never stay `Running`
        // forever — mark it failed so it shows up and can be cleared.
        if let Ok(mut inner) = job.lock() {
            if inner.status == JobStatus::Running {
                inner.status = JobStatus::Failed;
                inner.ended_at = Some(now_iso());
                inner.error = Some(format!("{error:#}"));
            }
        }
        emit_event(
            &app,
            "training://update",
            json!({ "job_id": job_id, "model_id": model_id, "status": JobStatus::Failed }),
        );
    }
}

fn run_job_inner(app: &tauri::AppHandle, job: Arc<Mutex<JobInner>>) -> Result<()> {
    let (job_id, model_id, script, dataset, started_at) = {
        let mut inner = job
            .lock()
            .map_err(|e| anyhow::anyhow!("job poisoned: {e}"))?;
        // A job cancelled while queued must not start.
        if inner.status == JobStatus::Cancelled {
            return Ok(());
        }
        inner.status = JobStatus::Running;
        inner.started_at = Some(now_iso());
        inner.progress_step = Some("starting".to_string());
        (
            inner.id.clone(),
            inner.model_id.clone(),
            inner.script.clone(),
            inner.dataset_file.clone(),
            inner.started_at.clone(),
        )
    };
    emit_event(
        app,
        "training://update",
        json!({ "job_id": job_id, "model_id": model_id, "status": JobStatus::Running }),
    );

    let state = app.state::<crate::state::AppState>();
    let models_dir = state.models_dir.clone();
    let training_dir = state.training_dir.clone();
    let data_dir = state.data_dir.clone();
    let experiments = ExperimentStore::new(state.experiments_path.clone());
    let python = state
        .python_command
        .clone()
        .context("python disappeared after enqueue")?;

    let started = Instant::now();
    let script_path = training_dir.join(&script);
    if !script_path.is_file() {
        fail_job(
            app,
            &job,
            &model_id,
            format!("training script not found: {}", script_path.display()),
        );
        return Ok(());
    }
    let dataset_path = data_dir.join(&dataset);
    if !dataset_path.is_file() {
        fail_job(
            app,
            &job,
            &model_id,
            format!("dataset not found: {}", dataset_path.display()),
        );
        return Ok(());
    }

    // Train into an isolated staging root: the live model directory is
    // only replaced after the fresh output fully validates (below), so
    // a failed run can never destroy the previously working model.
    // The staging root is unique per job so a concurrent import (which
    // stages under `.staging-<id>-import-*`) can never write into — or
    // delete — this run's staging area.
    let staging_root = models_dir.join(format!(".staging-{model_id}-{job_id}"));
    if let Err(error) = std::fs::remove_dir_all(&staging_root) {
        if error.kind() != std::io::ErrorKind::NotFound {
            fail_job(
                app,
                &job,
                &model_id,
                format!(
                    "could not reset the training staging directory {}: {error}",
                    staging_root.display()
                ),
            );
            return Ok(());
        }
    }
    if let Err(error) = std::fs::create_dir_all(&staging_root) {
        fail_job(
            app,
            &job,
            &model_id,
            format!(
                "could not create the training staging directory {}: {error}",
                staging_root.display()
            ),
        );
        return Ok(());
    }

    let mut command = Command::new(&python.executable);
    for argument in &python.prefix {
        command.arg(argument);
    }
    command
        .arg(&script_path)
        .arg("--data-dir")
        .arg(&data_dir)
        .arg("--output-dir")
        .arg(&staging_root)
        .current_dir(script_path.parent().unwrap_or(std::path::Path::new(".")))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Give the training process its own process group: a killed job must
    // not be able to signal or hold hostage the app's process group.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        command.creation_flags(CREATE_NEW_PROCESS_GROUP);
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => {
            fail_job(
                app,
                &job,
                &model_id,
                format!("could not start Python '{}': {error}", python.executable),
            );
            return Ok(());
        }
    };

    let stdout = child.stdout.take().expect("stdout piped");
    let stderr = child.stderr.take().expect("stderr piped");

    // Make the process killable for cancellation, then stream its output.
    let child_arc = Arc::new(Mutex::new(child));
    if let Ok(mut inner) = job.lock() {
        inner.child = Some(child_arc.clone());
    }

    // Cancellation must not depend on the process printing output: a
    // silent script would otherwise run to completion while the UI
    // already shows `Cancelled`. A watcher polls the job status and
    // kills the process the moment cancellation is requested. It exits
    // once the process is reaped (or was killed).
    {
        let watcher_job = job.clone();
        let watcher_child = child_arc.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let cancelled = watcher_job
                .lock()
                .map(|inner| inner.status == JobStatus::Cancelled)
                .unwrap_or(false);
            if let Ok(mut child) = watcher_child.lock() {
                match child.try_wait() {
                    Ok(Some(_)) => break, // process already exited
                    Ok(None) => {
                        if cancelled {
                            let _ = child.kill();
                        }
                    }
                    Err(_) => break,
                }
            } else {
                break;
            }
        });
    }
    // A cancel that arrived between spawn and the child handle being
    // registered must still take effect.
    if job
        .lock()
        .map(|inner| inner.status == JobStatus::Cancelled)
        .unwrap_or(false)
    {
        if let Ok(mut child) = child_arc.lock() {
            let _ = child.kill();
        }
    }

    // Capture stderr on a side thread (never block on both pipes).
    let stderr_tail = Arc::new(Mutex::new(Vec::new()));
    let stderr_writer = stderr_tail.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stderr);
        for line in reader.lines().map_while(Result::ok) {
            let Ok(mut tail) = stderr_writer.lock() else {
                break;
            };
            tail.push(line);
            if tail.len() > LOG_TAIL_LINES {
                tail.remove(0);
            }
        }
    });

    let reader = BufReader::new(stdout);
    let mut cancelled = false;
    for line in reader.lines() {
        let line = match line {
            Ok(line) => line,
            Err(_) => break,
        };
        if let Some(payload) = line.strip_prefix(PROGRESS_PREFIX) {
            if let Ok(progress) = serde_json::from_str::<Json>(payload) {
                let percent = progress
                    .get("percent")
                    .and_then(Json::as_u64)
                    .map(|v| v as u8);
                let step = progress
                    .get("step")
                    .and_then(Json::as_str)
                    .map(str::to_string);
                if let Ok(mut inner) = job.lock() {
                    inner.progress_percent = percent;
                    inner.progress_step = step.clone();
                }
                emit_event(
                    app,
                    "training://progress",
                    json!({ "job_id": job_id, "model_id": model_id, "percent": percent, "step": step }),
                );
                continue;
            }
        }
        if let Ok(mut inner) = job.lock() {
            inner.log_tail.push(line.clone());
            if inner.log_tail.len() > LOG_TAIL_LINES {
                inner.log_tail.remove(0);
            }
        }
        emit_event(
            app,
            "training://log",
            json!({ "job_id": job_id, "model_id": model_id, "line": line }),
        );
        // Cancellation can arrive while the process streams output.
        if let Ok(inner) = job.lock() {
            if inner.status == JobStatus::Cancelled {
                cancelled = true;
                break;
            }
        }
    }

    // Wait for the process to exit (killed first when cancelled).
    let exit = {
        let mut guard = match child_arc.lock() {
            Ok(guard) => guard,
            Err(error) => {
                fail_job(
                    app,
                    &job,
                    &model_id,
                    format!("training process handle poisoned: {error}"),
                );
                return Ok(());
            }
        };
        if cancelled {
            let _ = guard.kill();
        }
        guard.wait().ok().map(|status| status.code().unwrap_or(-1))
    };
    if let Ok(mut inner) = job.lock() {
        inner.child = None;
    }

    let duration_ms = started.elapsed().as_millis() as u64;
    let stderr_text = stderr_tail
        .lock()
        .map(|tail| tail.join("\n"))
        .unwrap_or_default();

    if cancelled {
        if let Ok(mut inner) = job.lock() {
            inner.status = JobStatus::Cancelled;
            inner.ended_at = Some(now_iso());
            inner.duration_ms = Some(duration_ms);
        }
        emit_update(app, &model_id, JobStatus::Cancelled);
        return Ok(());
    }

    let success = matches!(exit, Some(0));
    if !success {
        let code = exit.unwrap_or(-1);
        let message = if stderr_text.is_empty() {
            format!("python exited with code {code}")
        } else {
            format!("python exited with code {code}; last stderr:\n{stderr_text}")
        };
        fail_job(app, &job, &model_id, message);
        return Ok(());
    }

    // Validate the produced artifacts before declaring success and,
    // when training ran in the staging root, swap them into the live
    // models directory atomically. A custom or older script that wrote
    // straight into the live directory is validated in place without
    // the staged swap.
    let staged_dir = locate_staged_dir(&staging_root, &model_id)?;
    let output_dir = staged_dir
        .clone()
        .unwrap_or_else(|| models_dir.join(&model_id));

    let outcome = validate_trained_output(&output_dir).and_then(|(manifest, hash)| {
        if let Some(dir) = staged_dir.as_ref() {
            register_trained_output(&state, dir, &model_id, &manifest)?;
        }
        Ok((manifest, hash))
    });
    if staged_dir.is_some() {
        // Staging is never the live copy; any leftover is discarded.
        let _ = std::fs::remove_dir_all(&staging_root);
    }
    match outcome {
        Ok((manifest, hash)) => {
            let log_tail = job.lock().map(|inner| inner.log_tail.join("\n")).ok();
            let record = ExperimentRecord {
                id: generate_run_id("run"),
                model_id: manifest.id.clone(),
                model_name: manifest.name.clone(),
                model_version: Some(manifest.version.clone()),
                started_at: started_at.clone().unwrap_or_else(now_iso),
                ended_at: Some(now_iso()),
                duration_ms,
                status: ExperimentStatus::Succeeded,
                environment: "desktop-python".to_string(),
                environment_details: json!({
                    "python": python.description,
                    "script": script,
                }),
                dataset: manifest
                    .dataset
                    .clone()
                    .and_then(|dataset| serde_json::to_value(&dataset).ok())
                    .unwrap_or(Json::Null),
                config: manifest.training.clone().unwrap_or(Json::Null),
                random_seed: manifest
                    .training
                    .as_ref()
                    .and_then(|training| training.get("random_seed"))
                    .and_then(Json::as_i64),
                metrics: manifest.metrics.clone(),
                artifact_hash: Some(hash),
                lineage: experiment_lineage(&manifest),
                log_tail,
                error: None,
            };
            if let Err(error) = experiments.append(&record) {
                eprintln!("could not record the experiment: {error:#}");
            }
            if let Ok(mut inner) = job.lock() {
                inner.status = JobStatus::Succeeded;
                inner.ended_at = Some(now_iso());
                inner.duration_ms = Some(duration_ms);
                inner.exit_code = exit;
            }
            emit_update(app, &model_id, JobStatus::Succeeded);
            // Make the fresh artifact visible in the registry.
            crate::state::reload_model(app, &model_id);
        }
        Err(error) => {
            fail_job(
                app,
                &job,
                &model_id,
                format!("training output validation failed: {error:#}"),
            );
        }
    }
    Ok(())
}

/// Where a finished training pipeline wrote its output: the model
/// directory inside the staging root, a single sibling when the script
/// used a different directory name, or `None` when the script wrote
/// directly into the live models directory (custom or older pipelines).
///
/// An *ambiguous* staging root (several output directories) is a hard
/// error: falling back to the previously installed model would record
/// a "successful" experiment for a model that was never installed.
fn locate_staged_dir(
    staging_root: &std::path::Path,
    model_id: &str,
) -> Result<Option<std::path::PathBuf>, anyhow::Error> {
    let expected = staging_root.join(model_id);
    if expected.is_dir() {
        return Ok(Some(expected));
    }
    let mut directories: Vec<std::path::PathBuf> = std::fs::read_dir(staging_root)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    match directories.len() {
        0 => Ok(None),
        1 => Ok(directories.pop()),
        _ => {
            let names: Vec<String> = directories
                .iter()
                .map(|path| {
                    path.file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default()
                })
                .collect();
            bail!(
                "the training script produced several output directories in the staging root \
                 ({names:?}); cannot tell which one is the model",
            )
        }
    }
}

/// Validate one finished training output: the manifest must parse, the
/// artifact must exist, and a declared integrity hash must match the
/// actual file. A successful process exit code alone proves nothing.
fn validate_trained_output(
    dir: &std::path::Path,
) -> Result<(open_pmi_core::Manifest, String), anyhow::Error> {
    let (manifest, artifact) = open_pmi_core::read_model_dir(dir)
        .with_context(|| format!("training output {} did not validate", dir.display()))?;
    let actual = open_pmi_core::sha256_file(&artifact)?;
    if let Some(expected) = manifest.artifact.as_ref().and_then(|a| a.sha256.as_deref()) {
        if !actual.eq_ignore_ascii_case(expected) {
            bail!(
                "training output integrity check failed: manifest expects {expected}, found {actual}"
            );
        }
    }
    Ok((manifest, actual))
}

/// Gate a validated, staged training output into the live registry:
/// keep the model's stable identity, prove the fresh artifact actually
/// loads in the real engine, then swap it in atomically. Any failure
/// leaves the previously installed model untouched.
fn register_trained_output(
    state: &crate::state::AppState,
    staged_dir: &std::path::Path,
    model_id: &str,
    manifest: &open_pmi_core::Manifest,
) -> Result<(), anyhow::Error> {
    if manifest.id != model_id {
        bail!(
            "retraining must preserve the model identity: expected '{model_id}', the fresh manifest declares '{}'",
            manifest.id
        );
    }
    // Prove the fresh artifact loads through the real engine before the
    // previous model is replaced. Without a runtime library this check
    // is honestly skipped; the promote step still validates structure
    // and integrity.
    if state.engine.runtime_status().is_ok() {
        // The entry's origin is the staged directory itself — the engine
        // joins it with the manifest's relative artifact path.
        let entry = open_pmi_core::read_model_entry(staged_dir);
        state
            .engine
            .load(&entry)
            .with_context(|| format!("the trained model '{model_id}' could not be loaded"))?;
        // The staging session would keep pointing at the staging
        // directory; drop it so the next use loads lazily from the final
        // location.
        let _ = state.engine.unload(model_id);
    }
    open_pmi_core::promote_trained_dir(&state.models_dir, staged_dir, model_id)
        .with_context(|| format!("could not install the trained model '{model_id}'"))
}

fn experiment_lineage(manifest: &open_pmi_core::Manifest) -> Vec<LineageNode> {
    let dataset_meta = manifest
        .dataset
        .as_ref()
        .map(|dataset| json!({ "id": dataset.id, "name": dataset.name }))
        .unwrap_or(Json::Null);
    ExperimentRecord::desktop_lineage(
        &manifest.id,
        manifest
            .dataset
            .as_ref()
            .map(|d| d.name.as_str())
            .unwrap_or("dataset"),
        manifest
            .dataset
            .as_ref()
            .map(|d| d.id.as_str())
            .unwrap_or("dataset"),
        manifest
            .artifact
            .as_ref()
            .and_then(|artifact| artifact.sha256.as_deref()),
        manifest.metrics.as_ref(),
    )
    .into_iter()
    .chain(std::iter::once(LineageNode::Registration {
        id: format!("registry:{}", manifest.id),
        label: format!("Registered in the catalog — {}", manifest.name),
        parents: vec![format!("eval:{}", manifest.id)],
        meta: dataset_meta,
    }))
    .collect()
}

fn fail_job(app: &tauri::AppHandle, job: &Arc<Mutex<JobInner>>, model_id: &str, message: String) {
    if let Ok(mut inner) = job.lock() {
        inner.status = JobStatus::Failed;
        inner.ended_at = Some(now_iso());
        inner.error = Some(message.clone());
        inner.log_tail.push(message);
    }
    emit_update(app, model_id, JobStatus::Failed);
}

fn emit_update(app: &tauri::AppHandle, model_id: &str, status: JobStatus) {
    emit_event(
        app,
        "training://update",
        json!({ "model_id": model_id, "status": status }),
    );
}

fn emit_event(app: &tauri::AppHandle, channel: &str, payload: Json) {
    if let Err(error) = app.emit(channel, payload) {
        eprintln!("could not emit {channel}: {error}");
    }
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}
