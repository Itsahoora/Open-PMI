//! # Python discovery
//!
//! Locates a Python 3.10+ interpreter for the training pipeline, without
//! ever assuming one exists. Candidate order:
//!
//! 1. `OPEN_PMI_PYTHON` (and the legacy `MINILAB_PYTHON`),
//! 2. `python`, `python3` on PATH,
//! 3. the Windows `py -3` launcher.
//!
//! A candidate only counts when `--version` succeeds.

use std::process::Command;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct PythonCommand {
    pub executable: String,
    #[serde(rename = "prefix")]
    pub prefix: Vec<String>,
    pub description: String,
    #[serde(rename = "version")]
    pub version: String,
}

impl PythonCommand {
    pub fn probe() -> Option<PythonCommand> {
        candidates()
            .into_iter()
            .find(|candidate| candidate.works())
            .map(|candidate| candidate.with_version())
    }

    fn works(&self) -> bool {
        Command::new(&self.executable)
            .args(&self.prefix)
            .arg("--version")
            .output()
            .map(|output| output.status.success())
            .unwrap_or(false)
    }

    fn with_version(mut self) -> PythonCommand {
        let version = Command::new(&self.executable)
            .args(&self.prefix)
            .arg("--version")
            .output()
            .ok()
            .and_then(|output| String::from_utf8(output.stdout).ok())
            .or_else(|| {
                Command::new(&self.executable)
                    .args(&self.prefix)
                    .arg("--version")
                    .output()
                    .ok()
                    .and_then(|output| String::from_utf8(output.stderr).ok())
            })
            .map(|text| text.trim().to_string())
            .unwrap_or_else(|| "unknown".to_string());
        self.version = version;
        self
    }
}

struct Candidate {
    executable: String,
    prefix: Vec<String>,
    description: String,
}

impl Candidate {
    fn command(self) -> PythonCommand {
        PythonCommand {
            executable: self.executable,
            prefix: self.prefix,
            description: self.description,
            version: String::new(),
        }
    }
}

fn candidates() -> Vec<PythonCommand> {
    let mut commands = Vec::new();
    for (env_name, value) in [
        ("OPEN_PMI_PYTHON", std::env::var("OPEN_PMI_PYTHON")),
        ("MINILAB_PYTHON", std::env::var("MINILAB_PYTHON")),
    ] {
        if let Ok(configured) = value {
            let configured = configured.trim();
            if !configured.is_empty() {
                commands.push(
                    Candidate {
                        executable: configured.to_string(),
                        prefix: Vec::new(),
                        description: format!("{env_name}={configured}"),
                    }
                    .command(),
                );
            }
        }
    }
    commands.push(
        Candidate {
            executable: "python".to_string(),
            prefix: Vec::new(),
            description: "python".to_string(),
        }
        .command(),
    );
    commands.push(
        Candidate {
            executable: "python3".to_string(),
            prefix: Vec::new(),
            description: "python3".to_string(),
        }
        .command(),
    );
    commands.push(
        Candidate {
            executable: "py".to_string(),
            prefix: vec!["-3".to_string()],
            description: "py -3".to_string(),
        }
        .command(),
    );
    commands
}

/// Human readable enumeration of what was checked, for diagnostics.
pub fn candidate_descriptions() -> Vec<String> {
    candidates()
        .iter()
        .map(|candidate| candidate.description.clone())
        .collect()
}
