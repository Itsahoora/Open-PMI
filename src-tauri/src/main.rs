mod inference;
mod models;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::{Arc, RwLock};
use std::time::Instant;

use serde::Serialize;
use serde_json::Value as JsonValue;
use tauri::Manager;

use crate::inference::{InferenceEngine, ModelCatalogEntry};
use crate::models::{
    DiabetesInput, DiabetesOutput, ModelInfo, ProjectType, TitanicInput, TitanicOutput,
};

#[derive(Clone)]
struct AppState {
    inference_engine: Arc<RwLock<InferenceEngine>>,
    /// Writable directory containing the active model artifacts.
    models_dir: PathBuf,
    /// Bundled (or development) training scripts.
    training_dir: PathBuf,
    /// Bundled (or development) CSV training datasets.
    data_dir: PathBuf,
    /// Whether a Python executable was discovered at startup.
    python_available: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
struct TrainingResult {
    success: bool,
    exit_code: i32,
    stdout: String,
    stderr: String,
    duration_ms: u64,
    output_dir: String,
}

#[tauri::command]
fn predict_titanic(
    state: tauri::State<'_, AppState>,
    input: TitanicInput,
) -> Result<TitanicOutput, String> {
    let mut engine = state
        .inference_engine
        .write()
        .map_err(|error| error.to_string())?;
    engine.predict_titanic(input).map_err(|error| error.to_string())
}

#[tauri::command]
fn predict_diabetes(
    state: tauri::State<'_, AppState>,
    input: DiabetesInput,
) -> Result<DiabetesOutput, String> {
    let mut engine = state
        .inference_engine
        .write()
        .map_err(|error| error.to_string())?;
    engine.predict_diabetes(input).map_err(|error| error.to_string())
}

#[tauri::command]
fn get_model_info(
    state: tauri::State<'_, AppState>,
    project_type: ProjectType,
) -> Result<ModelInfo, String> {
    let engine = state
        .inference_engine
        .read()
        .map_err(|error| error.to_string())?;
    engine
        .get_model_info(project_type)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn list_available_models(state: tauri::State<'_, AppState>) -> Result<Vec<ModelInfo>, String> {
    let engine = state
        .inference_engine
        .read()
        .map_err(|error| error.to_string())?;
    engine.list_models().map_err(|error| error.to_string())
}

#[tauri::command]
fn list_model_catalog(state: tauri::State<'_, AppState>) -> Result<Vec<ModelCatalogEntry>, String> {
    let engine = state
        .inference_engine
        .read()
        .map_err(|error| error.to_string())?;
    Ok(engine.list_catalog())
}

/// Reports whether a Python executable was discovered at application startup.
/// Used by the frontend to show a clear training prerequisite status.
#[tauri::command]
fn check_python_available(state: tauri::State<'_, AppState>) -> Result<bool, String> {
    Ok(state.python_available)
}

#[tauri::command]
async fn run_training(
    project: String,
    state: tauri::State<'_, AppState>,
) -> Result<TrainingResult, String> {
    let (script_name, data_file, project_name) = match project.as_str() {
        "titanic" => ("train_titanic.py", "titanic.csv", "titanic"),
        "diabetes" => ("train_diabetes.py", "diabetes.csv", "diabetes"),
        other => return Err(format!("unknown training project: {other}")),
    };

    let state = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let started = Instant::now();
        let output_dir = state.models_dir.clone();
        let script = state.training_dir.join(script_name);
        let dataset = state.data_dir.join(data_file);

        let mut stderr = String::new();
        if !script.is_file() {
            stderr.push_str(&format!(
                "Training script not found: {}. The installed app should include python/training in its resources.",
                script.display()
            ));
            return Ok(TrainingResult {
                success: false,
                exit_code: -1,
                stdout: String::new(),
                stderr,
                duration_ms: elapsed_ms(started),
                output_dir: output_dir.display().to_string(),
            });
        }
        if !dataset.is_file() {
            stderr.push_str(&format!(
                "Training dataset not found: {}. The installed app should include data/ in its resources.",
                dataset.display()
            ));
            return Ok(TrainingResult {
                success: false,
                exit_code: -1,
                stdout: String::new(),
                stderr,
                duration_ms: elapsed_ms(started),
                output_dir: output_dir.display().to_string(),
            });
        }
        if let Err(error) = fs::create_dir_all(&output_dir) {
            stderr.push_str(&format!(
                "Could not create writable output directory {}: {error}",
                output_dir.display()
            ));
            return Ok(TrainingResult {
                success: false,
                exit_code: -1,
                stdout: String::new(),
                stderr,
                duration_ms: elapsed_ms(started),
                output_dir: output_dir.display().to_string(),
            });
        }

        let output = match run_python_script(&script, &state.data_dir, &output_dir) {
            Ok(output) => output,
            Err(error) => {
                stderr.push_str(&format!("Could not start Python: {error}"));
                return Ok(TrainingResult {
                    success: false,
                    exit_code: -1,
                    stdout: String::new(),
                    stderr,
                    duration_ms: elapsed_ms(started),
                    output_dir: output_dir.display().to_string(),
                });
            }
        };

        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        stderr.push_str(&String::from_utf8_lossy(&output.stderr));
        let mut success = output.status.success();
        let mut exit_code = output.status.code().unwrap_or(-1);

        if success {
            match validate_training_output(&output_dir, project_name) {
                Ok(()) => {
                    if let Ok(mut engine) = state.inference_engine.write() {
                        engine.reload(output_dir.clone());
                    }
                }
                Err(error) => {
                    success = false;
                    exit_code = -2;
                    stderr.push_str(&format!("\nTraining output validation failed: {error}"));
                }
            }
        }

        Ok(TrainingResult {
            success,
            exit_code,
            stdout,
            stderr,
            duration_ms: elapsed_ms(started),
            output_dir: output_dir.display().to_string(),
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn elapsed_ms(started: Instant) -> u64 {
    started.elapsed().as_millis().min(u64::MAX as u128) as u64
}

#[derive(Clone)]
struct PythonCommand {
    executable: String,
    prefix: Vec<String>,
    description: String,
}

fn python_commands() -> Vec<PythonCommand> {
    let mut commands = Vec::new();
    for (env_name, value) in [
        ("OPEN_PMI_PYTHON", std::env::var("OPEN_PMI_PYTHON")),
        ("MINILAB_PYTHON", std::env::var("MINILAB_PYTHON")),
    ] {
        if let Ok(configured) = value {
            let configured = configured.trim();
            if !configured.is_empty() {
                commands.push(PythonCommand {
                    executable: configured.to_string(),
                    prefix: Vec::new(),
                    description: format!("{env_name}={configured}"),
                });
            }
        }
    }
    commands.push(PythonCommand {
        executable: "python".to_string(),
        prefix: Vec::new(),
        description: "python".to_string(),
    });
    commands.push(PythonCommand {
        executable: "python3".to_string(),
        prefix: Vec::new(),
        description: "python3".to_string(),
    });
    commands.push(PythonCommand {
        executable: "py".to_string(),
        prefix: vec!["-3".to_string()],
        description: "py -3".to_string(),
    });
    commands
}

fn run_python_script(script: &Path, data_dir: &Path, output_dir: &Path) -> io::Result<Output> {
    let commands = python_commands();
    let mut last_error = None;

    for command in &commands {
        let mut process = Command::new(&command.executable);
        for argument in &command.prefix {
            process.arg(argument);
        }
        let result = process
            .arg(script)
            .arg("--data-dir")
            .arg(data_dir)
            .arg("--output-dir")
            .arg(output_dir)
            .current_dir(
                script
                    .parent()
                    .unwrap_or_else(|| Path::new(".")),
            )
            .output();

        match result {
            Ok(output) => return Ok(output),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                last_error = Some(error);
            }
            Err(error) => return Err(error),
        }
    }

    let checked = commands
        .iter()
        .map(|command| command.description.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    Err(last_error.unwrap_or_else(|| {
        io::Error::new(
            io::ErrorKind::NotFound,
            "no Python executable candidates were configured",
        )
    }))
    .map_err(|error| {
        io::Error::new(
            error.kind(),
            format!(
                "{error}. Python 3.10+ with scikit-learn, pandas, numpy, joblib, skl2onnx and onnx is required for training. Install Python from python.org, install dependencies with `pip install -r python/requirements.txt`, or set OPEN_PMI_PYTHON (or legacy MINILAB_PYTHON) to a Python executable. Checked: {checked}"
            ),
        )
    })
}

fn validate_training_output(models_dir: &Path, project: &str) -> Result<(), String> {
    let project_dir = models_dir.join(project);
    for file_name in ["model.onnx", "metadata.json", "pipeline.joblib"] {
        let path = project_dir.join(file_name);
        if !path.is_file() {
            return Err(format!("missing {}", path.display()));
        }
        if fs::metadata(&path)
            .map(|metadata| metadata.len() == 0)
            .unwrap_or(true)
        {
            return Err(format!("empty file {}", path.display()));
        }
    }

    let metadata_path = project_dir.join("metadata.json");
    let content = fs::read_to_string(&metadata_path)
        .map_err(|error| format!("could not read {}: {error}", metadata_path.display()))?;
    let metadata: JsonValue = serde_json::from_str(&content)
        .map_err(|error| format!("invalid metadata JSON in {}: {error}", metadata_path.display()))?;

    let metrics = metadata
        .get("metrics")
        .and_then(JsonValue::as_object)
        .ok_or_else(|| "metadata.metrics must be an object".to_string())?;
    for key in ["accuracy", "precision", "recall", "f1_score", "roc_auc"] {
        let valid = metrics
            .get(key)
            .and_then(JsonValue::as_f64)
            .map(|value| value.is_finite())
            .unwrap_or(false);
        if !valid {
            return Err(format!("metadata.metrics.{key} is missing or invalid"));
        }
    }
    let has_features = metadata
        .get("feature_names")
        .and_then(JsonValue::as_array)
        .map(|features| !features.is_empty())
        .unwrap_or(false);
    if !has_features {
        return Err("metadata.feature_names is missing or empty".to_string());
    }
    Ok(())
}

fn find_project_root() -> Option<PathBuf> {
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
            let training_script = ancestor.join("python").join("training").join("train_titanic.py");
            let dataset = ancestor.join("data").join("titanic.csv");
            if training_script.exists() || dataset.exists() {
                return Some(ancestor.to_path_buf());
            }
        }
    }
    None
}

fn has_model_pair(path: &Path, project: &str) -> bool {
    let project_dir = path.join(project);
    project_dir.join("model.onnx").is_file() && project_dir.join("metadata.json").is_file()
}

fn copy_baseline_models(source: &Path, target: &Path, project: &str) -> bool {
    let source_dir = source.join(project);
    if !has_model_pair(source, project) {
        return false;
    }
    let target_dir = target.join(project);
    if fs::create_dir_all(&target_dir).is_err() {
        return false;
    }
    let mut copied = true;
    for file_name in ["model.onnx", "metadata.json", "pipeline.joblib"] {
        let from = source_dir.join(file_name);
        if !from.is_file() {
            continue;
        }
        if fs::copy(&from, target_dir.join(file_name)).is_err() {
            copied = false;
        }
    }
    copied
}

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
            "Could not create writable model directory {}; falling back to {}",
            target.display(),
            resource_models.display()
        );
        return resource_models;
    }

    let mut sources = vec![resource_models.clone()];
    if let Some(root) = dev_root {
        sources.push(root.join("src-tauri").join("models"));
    }

    for project in ["titanic", "diabetes"] {
        if has_model_pair(&target, project) {
            continue;
        }
        for source in &sources {
            if copy_baseline_models(source, &target, project) {
                break;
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
    if bundled.join("titanic.csv").is_file() && bundled.join("diabetes.csv").is_file() {
        return bundled;
    }
    dev_root.map(|root| root.join("data")).unwrap_or(bundled)
}

fn runtime_library_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let resource_dir = app
                .path()
                .resource_dir()
                .unwrap_or_else(|_| PathBuf::from("resources"));
            let dev_root = find_project_root();
            let app_data_dir = app.path().app_data_dir().ok();

            let models_dir = prepare_models_dir(
                app_data_dir,
                &resource_dir,
                dev_root.as_deref(),
            );
            let training_dir = resolve_training_dir(&resource_dir, dev_root.as_deref());
            let data_dir = resolve_data_dir(&resource_dir, dev_root.as_deref());

            let bundled_library = resource_dir
                .join("runtime")
                .join(runtime_library_name());
            if bundled_library.is_file() {
                std::env::set_var("ORT_DYLIB_PATH", &bundled_library);
            }

            // Probe for a Python executable at startup so the frontend can show
            // a clear prerequisite status instead of an opaque training failure.
            let python_available = !python_commands().is_empty()
                && python_commands()
                    .iter()
                    .any(|command| {
                        Command::new(&command.executable)
                            .arg("--version")
                            .output()
                            .map(|output| output.status.success())
                            .unwrap_or(false)
                    });

            app.manage(AppState {
                inference_engine: Arc::new(RwLock::new(InferenceEngine::new(models_dir.clone()))),
                models_dir,
                training_dir,
                data_dir,
                python_available,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            predict_titanic,
            predict_diabetes,
            get_model_info,
            list_available_models,
            list_model_catalog,
            run_training,
            check_python_available
        ])
        .run(tauri::generate_context!())
        .expect("error while running Tauri application");
}

fn main() {
    run();
}
