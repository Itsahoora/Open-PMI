//! # Experiment Engine — records, lineage and the JSONL store
//!
//! Every training run (desktop Python pipeline, browser worker, or an
//! imported model's recorded history) is an [`ExperimentRecord`] with a
//! lineage graph from dataset to evaluation. Records are appended to a
//! JSONL file under the app-data directory; the store tolerates a torn
//! final line (crash-safe append) and never deletes history on upgrade.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;

/// One node of the lineage graph. Nodes reference parents by id, so the
/// graph is stored flat and rendered by the visualization engine.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case", tag = "kind")]
pub enum LineageNode {
    Dataset {
        id: String,
        label: String,
        #[serde(default)]
        meta: Json,
    },
    Preprocessing {
        id: String,
        label: String,
        parents: Vec<String>,
        #[serde(default)]
        meta: Json,
    },
    TrainingRun {
        id: String,
        label: String,
        parents: Vec<String>,
        #[serde(default)]
        meta: Json,
    },
    Artifact {
        id: String,
        label: String,
        parents: Vec<String>,
        #[serde(default)]
        meta: Json,
    },
    Evaluation {
        id: String,
        label: String,
        parents: Vec<String>,
        #[serde(default)]
        meta: Json,
    },
    Registration {
        id: String,
        label: String,
        parents: Vec<String>,
        #[serde(default)]
        meta: Json,
    },
}

impl LineageNode {
    pub fn id(&self) -> &str {
        match self {
            LineageNode::Dataset { id, .. }
            | LineageNode::Preprocessing { id, .. }
            | LineageNode::TrainingRun { id, .. }
            | LineageNode::Artifact { id, .. }
            | LineageNode::Evaluation { id, .. }
            | LineageNode::Registration { id, .. } => id,
        }
    }

    pub fn label(&self) -> &str {
        match self {
            LineageNode::Dataset { label, .. }
            | LineageNode::Preprocessing { label, .. }
            | LineageNode::TrainingRun { label, .. }
            | LineageNode::Artifact { label, .. }
            | LineageNode::Evaluation { label, .. }
            | LineageNode::Registration { label, .. } => label,
        }
    }

    pub fn parents(&self) -> &[String] {
        match self {
            LineageNode::Dataset { .. } => &[],
            LineageNode::Preprocessing { parents, .. }
            | LineageNode::TrainingRun { parents, .. }
            | LineageNode::Artifact { parents, .. }
            | LineageNode::Evaluation { parents, .. }
            | LineageNode::Registration { parents, .. } => parents,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExperimentStatus {
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

/// A full, reproducible record of one training run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExperimentRecord {
    /// Unique id (time-ordered, e.g. `run-1734500000-a1b2`).
    pub id: String,
    pub model_id: String,
    pub model_name: String,
    pub model_version: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
    pub status: ExperimentStatus,
    /// Where the computation happened: "desktop-python", "browser-worker", …
    pub environment: String,
    /// Environment details actually observed (python version, worker
    /// backend, …). Never fabricated.
    #[serde(default)]
    pub environment_details: Json,
    /// Dataset reference (id, name, version/hash if known).
    #[serde(default)]
    pub dataset: Json,
    /// Hyperparameters and preprocessing configuration.
    #[serde(default)]
    pub config: Json,
    /// Seed recorded for reproducibility, if the trainer uses one.
    #[serde(default)]
    pub random_seed: Option<i64>,
    /// Evaluation metrics as produced by the trainer.
    #[serde(default)]
    pub metrics: Option<Json>,
    /// SHA-256 of the produced artifact.
    #[serde(default)]
    pub artifact_hash: Option<String>,
    /// Full lineage graph of the run.
    #[serde(default)]
    pub lineage: Vec<LineageNode>,
    /// Tail of the execution log (last N lines).
    #[serde(default)]
    pub log_tail: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

impl ExperimentRecord {
    /// Build the canonical lineage chain for a desktop training run.
    pub fn desktop_lineage(
        model_id: &str,
        dataset_label: &str,
        dataset_id: &str,
        artifact_hash: Option<&str>,
        metrics: Option<&Json>,
    ) -> Vec<LineageNode> {
        let dataset_node = LineageNode::Dataset {
            id: format!("dataset:{dataset_id}"),
            label: dataset_label.to_string(),
            meta: Json::from(dataset_id),
        };
        let preprocessing = LineageNode::Preprocessing {
            id: format!("prep:{model_id}"),
            label: "Impute + standardize (fit on train split)".to_string(),
            parents: vec![dataset_node.id().to_string()],
            meta: Json::Null,
        };
        let training = LineageNode::TrainingRun {
            id: format!("train:{model_id}"),
            label: format!("Training run — {model_id}"),
            parents: vec![preprocessing.id().to_string()],
            meta: Json::Null,
        };
        let artifact = LineageNode::Artifact {
            id: format!("artifact:{model_id}"),
            label: format!("ONNX artifact — {model_id}"),
            parents: vec![training.id().to_string()],
            meta: artifact_hash.map(Json::from).unwrap_or(Json::Null),
        };
        let evaluation = LineageNode::Evaluation {
            id: format!("eval:{model_id}"),
            label: "Hold-out evaluation".to_string(),
            parents: vec![artifact.id().to_string()],
            meta: metrics.cloned().unwrap_or(Json::Null),
        };
        vec![dataset_node, preprocessing, training, artifact, evaluation]
    }
}

/// Append-only JSONL store of experiment records.
pub struct ExperimentStore {
    path: PathBuf,
}

impl ExperimentStore {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn append(&self, record: &ExperimentRecord) -> Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .with_context(|| "could not create the experiments directory")?;
        }
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .with_context(|| format!("could not open {}", self.path.display()))?;
        let mut line = serde_json::to_vec(record).context("could not serialize the experiment")?;
        line.push(b'\n');
        file.write_all(&line)
            .with_context(|| "could not append the experiment record")?;
        Ok(())
    }

    /// Read all records, newest first. Torn final lines (interrupted
    /// writes) are skipped rather than failing the whole read.
    pub fn list(&self) -> Result<Vec<ExperimentRecord>> {
        if !self.path.is_file() {
            return Ok(Vec::new());
        }
        let content = fs::read_to_string(&self.path)
            .with_context(|| format!("could not read {}", self.path.display()))?;
        let mut records = Vec::new();
        for line in content.lines() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            match serde_json::from_str::<ExperimentRecord>(line) {
                Ok(record) => records.push(record),
                Err(error) => {
                    eprintln!(
                        "skipping corrupted experiment line in {}: {error}",
                        self.path.display()
                    );
                }
            }
        }
        records.reverse();
        Ok(records)
    }

    pub fn get(&self, id: &str) -> Result<Option<ExperimentRecord>> {
        Ok(self.list()?.into_iter().find(|record| record.id == id))
    }
}

/// Generate a time-ordered, lexically unique run id.
///
/// Uses the full nanosecond timestamp plus a process-wide monotonic
/// counter: truncating to the low 24 bits collided for starts exactly
/// k·16,777,216 ns apart (two rapid enqueues shared one job id, and
/// cancellation would then only ever hit the first).
pub fn generate_run_id(prefix: &str) -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    // Full timestamp + per-process counter: collision-free for any two
    // calls, however close together.
    format!("{prefix}-{nanos:x}-{count:x}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn demo_record(id: &str, status: ExperimentStatus) -> ExperimentRecord {
        ExperimentRecord {
            id: id.to_string(),
            model_id: "titanic".into(),
            model_name: "Titanic Survival Predictor".into(),
            model_version: Some("1.1.0".into()),
            started_at: "2026-12-01T10:00:00Z".into(),
            ended_at: Some("2026-12-01T10:00:12Z".into()),
            duration_ms: 12_000,
            status,
            environment: "desktop-python".into(),
            environment_details: json!({"python": "3.12"}),
            dataset: json!({"id": "titanic", "name": "Titanic"}),
            config: json!({"n_estimators": 120}),
            random_seed: Some(42),
            metrics: Some(json!({"accuracy": 0.8})),
            artifact_hash: Some("deadbeef".into()),
            lineage: ExperimentRecord::desktop_lineage(
                "titanic",
                "Titanic",
                "titanic",
                Some("deadbeef"),
                Some(&json!({"accuracy": 0.8})),
            ),
            log_tail: Some("done".into()),
            error: None,
        }
    }

    #[test]
    fn lineage_forms_a_chain() {
        let record = demo_record("run-1", ExperimentStatus::Succeeded);
        let ids: Vec<&str> = record.lineage.iter().map(LineageNode::id).collect();
        assert_eq!(ids.len(), 5);
        for window in record.lineage.windows(2) {
            assert_eq!(
                window[1].parents().first().map(String::as_str),
                Some(window[0].id())
            );
        }
    }

    #[test]
    fn store_round_trips_records() {
        let dir = tempfile::tempdir().expect("tempdir");
        let store = ExperimentStore::new(dir.path().join("experiments.jsonl"));
        store
            .append(&demo_record("run-1", ExperimentStatus::Succeeded))
            .expect("append");
        store
            .append(&demo_record("run-2", ExperimentStatus::Failed))
            .expect("append");
        let records = store.list().expect("list");
        assert_eq!(records.len(), 2);
        // Newest first.
        assert_eq!(records[0].id, "run-2");
        assert_eq!(records[0].status, ExperimentStatus::Failed);
        assert!(store.get("run-1").expect("get").is_some());
        assert!(store.get("missing").expect("get missing").is_none());
    }

    #[test]
    fn store_survives_torn_last_line() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("experiments.jsonl");
        fs::write(&path, "").expect("write");
        let store = ExperimentStore::new(&path);
        store
            .append(&demo_record("run-1", ExperimentStatus::Succeeded))
            .expect("append");
        // Simulate a crash mid-append.
        {
            let mut file = OpenOptions::new().append(true).open(&path).unwrap();
            file.write_all(br#"{"id":"run-2","model_id":"ti"#).unwrap();
        }
        let records = store.list().expect("list");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].id, "run-1");
    }

    #[test]
    fn run_ids_are_unique_and_prefixed() {
        let first = generate_run_id("run");
        let second = generate_run_id("run");
        assert!(first.starts_with("run-"));
        assert_ne!(first, second);
    }
}
