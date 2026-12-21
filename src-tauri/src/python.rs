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
use std::time::{Duration, Instant};

use serde::Serialize;

/// How long a candidate interpreter gets to answer `--version` before it
/// is considered broken. Without this, a hanging `python` shim on PATH
/// would freeze app startup forever (the probe runs synchronously in
/// `setup`).
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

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
            .find_map(|candidate| probe_candidate(&candidate))
    }
}

/// Run `--version` with a timeout and return the filled command when the
/// interpreter answers. The version string is parsed from the same run —
/// the previous implementation ran every candidate twice.
fn probe_candidate(candidate: &PythonCommand) -> Option<PythonCommand> {
    let mut command = Command::new(&candidate.executable);
    command.args(&candidate.prefix).arg("--version");
    let output = run_with_timeout(command, PROBE_TIMEOUT)?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8(output.stdout)
        .ok()
        .filter(|text| !text.trim().is_empty())
        .or_else(|| String::from_utf8(output.stderr).ok())?
        .trim()
        .to_string();
    if text.is_empty() {
        return None;
    }
    let mut filled = candidate.clone();
    filled.version = text;
    Some(filled)
}

/// Run a command to completion, killing it when it exceeds `timeout`.
fn run_with_timeout(mut command: Command, timeout: Duration) -> Option<std::process::Output> {
    let start = Instant::now();
    let mut child = command
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .ok()?;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child.wait_with_output().ok(),
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return None;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => return None,
        }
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
