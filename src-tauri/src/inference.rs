use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use anyhow::{Context, Result};
use ort::environment::Environment;
use serde::Serialize;
use ort::session::builder::{GraphOptimizationLevel, SessionBuilder};
use ort::session::{Session, SessionOutputs};
use ort::value::Tensor;
use serde_json::Value as JsonValue;

use crate::models::{
    DatasetInfo, DiabetesInput, DiabetesOutput, ModelInfo, ModelMetadata, ProjectType,
    TitanicInput, TitanicOutput,
};

const DISCLAIMER: &str = "This prediction is for educational purposes only. It is not a diagnosis or treatment recommendation. Consult a healthcare professional for medical advice.";

/// Complete two-project status for the Model Observatory. Unlike
/// `list_models`, this includes projects whose artifacts are unavailable so
/// the UI can show a real loading state instead of an empty list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ModelCatalogEntry {
    pub project_type: ProjectType,
    pub name: String,
    pub description: String,
    pub model_type: String,
    pub model_version: Option<String>,
    pub status: String,
    pub features: Vec<String>,
    pub metrics: Option<JsonValue>,
    pub training_date: Option<String>,
    pub dataset_info: Option<DatasetInfo>,
    pub disclaimer: Option<String>,
    pub error: Option<String>,
}

pub struct InferenceEngine {
    titanic_session: Option<Session>,
    diabetes_session: Option<Session>,
    titanic_metadata: Option<ModelMetadata>,
    diabetes_metadata: Option<ModelMetadata>,
    models_dir: PathBuf,
    init_error: Option<String>,
}

impl InferenceEngine {
    pub fn new(models_dir: PathBuf) -> Self {
        let mut engine = Self {
            titanic_session: None,
            diabetes_session: None,
            titanic_metadata: None,
            diabetes_metadata: None,
            models_dir,
            init_error: None,
        };
        engine.load_models();
        engine
    }

    pub fn reload(&mut self, models_dir: PathBuf) {
        self.titanic_session = None;
        self.diabetes_session = None;
        self.titanic_metadata = None;
        self.diabetes_metadata = None;
        self.models_dir = models_dir;
        self.init_error = None;
        self.load_models();
    }

    fn load_models(&mut self) {
        let environment = match runtime_environment() {
            Ok(environment) => environment,
            Err(error) => {
                self.init_error = Some(format!("ONNX Runtime initialization failed: {error:#}"));
                return;
            }
        };

        let titanic_dir = self.models_dir.join("titanic");
        let diabetes_dir = self.models_dir.join("diabetes");

        self.titanic_metadata = match Self::load_metadata(&titanic_dir.join("metadata.json")) {
            Ok(metadata) => Some(metadata),
            Err(error) => {
                eprintln!("Titanic metadata unavailable: {error:#}");
                None
            }
        };
        self.diabetes_metadata = match Self::load_metadata(&diabetes_dir.join("metadata.json")) {
            Ok(metadata) => Some(metadata),
            Err(error) => {
                eprintln!("Diabetes metadata unavailable: {error:#}");
                None
            }
        };

        self.titanic_session = match Self::load_session(&environment, &titanic_dir.join("model.onnx"))
        {
            Ok(session) => Some(session),
            Err(error) => {
                eprintln!("Titanic model unavailable: {error:#}");
                None
            }
        };
        self.diabetes_session =
            match Self::load_session(&environment, &diabetes_dir.join("model.onnx")) {
                Ok(session) => Some(session),
                Err(error) => {
                    eprintln!("Diabetes model unavailable: {error:#}");
                    None
                }
            };
    }

    fn load_session(environment: &Environment, model_path: &Path) -> Result<Session> {
        if !model_path.exists() {
            anyhow::bail!("missing ONNX file at {}", model_path.display());
        }

        SessionBuilder::new(environment)?
            .with_optimization_level(GraphOptimizationLevel::Level1)
            .map_err(|error| anyhow::anyhow!("could not set ONNX optimization level: {error}"))?
            .with_intra_threads(1)
            .map_err(|error| anyhow::anyhow!("could not set ONNX thread count: {error}"))?
            .commit_from_file(model_path)
            .with_context(|| format!("could not load {}", model_path.display()))
    }

    fn load_metadata(path: &Path) -> Result<ModelMetadata> {
        if !path.exists() {
            anyhow::bail!("missing metadata file at {}", path.display());
        }
        let content = std::fs::read_to_string(path)
            .with_context(|| format!("could not read {}", path.display()))?;
        serde_json::from_str(&content).with_context(|| format!("invalid JSON in {}", path.display()))
    }

    pub fn predict_titanic(&mut self, input: TitanicInput) -> Result<TitanicOutput> {
        let missing_message = self.missing_model_message("Titanic");
        let metadata = self
            .titanic_metadata
            .as_ref()
            .context("Titanic metadata is not loaded; run the training script again")?;
        let features = self.preprocess_titanic(&input, metadata)?;
        let session = self
            .titanic_session
            .as_mut()
            .context(missing_message)?;
        let probability = Self::run_binary_classifier(session, features)?;

        Ok(TitanicOutput {
            survival_probability: probability,
            prediction: if probability >= 0.5 { 1 } else { 0 },
            confidence: probability.max(1.0 - probability),
        })
    }

    pub fn predict_diabetes(&mut self, input: DiabetesInput) -> Result<DiabetesOutput> {
        let missing_message = self.missing_model_message("Diabetes");
        let metadata = self
            .diabetes_metadata
            .as_ref()
            .context("Diabetes metadata is not loaded; run the training script again")?;
        let features = self.preprocess_diabetes(&input, metadata)?;
        let disclaimer = metadata
            .disclaimer
            .clone()
            .unwrap_or_else(|| DISCLAIMER.to_string());
        let session = self
            .diabetes_session
            .as_mut()
            .context(missing_message)?;
        let probability = Self::run_binary_classifier(session, features)?;

        Ok(DiabetesOutput {
            diabetes_probability: probability,
            prediction: if probability >= 0.5 { 1 } else { 0 },
            confidence: probability.max(1.0 - probability),
            disclaimer,
        })
    }

    fn missing_model_message(&self, project: &str) -> String {
        if let Some(error) = &self.init_error {
            return format!("{project} inference unavailable: {error}");
        }
        format!(
            "{project} model is not loaded. Train it with the Training Lab and restart the app. Expected directory: {}",
            self.models_dir.display()
        )
    }

    fn run_binary_classifier(session: &mut Session, features: Vec<f32>) -> Result<f32> {
        let shape = [1usize, features.len()];
        let input_tensor = Tensor::from_array((shape, features))
            .context("could not create ONNX input tensor")?;
        let outputs = session
            .run(ort::inputs![input_tensor])
            .context("ONNX inference failed")?;
        Self::positive_class_probability(&outputs)
    }

    fn positive_class_probability(outputs: &SessionOutputs<'_>) -> Result<f32> {
        for output in outputs.values() {
            let (shape, data) = match output.try_extract_tensor::<f32>() {
                Ok(tensor) => tensor,
                Err(_) => continue,
            };
            let dimensions: &[i64] = &**shape;
            let values: Vec<f32> = match dimensions {
                [count] if *count > 0 => data.to_vec(),
                [rows, columns] if *rows > 0 && *columns > 0 => {
                    let columns = *columns as usize;
                    if data.len() < columns {
                        continue;
                    }
                    data[..columns].to_vec()
                }
                _ => continue,
            };

            if values.len() < 2 {
                continue;
            }
            let first = values[0];
            let second = values[1];
            let inside_range = [first, second]
                .iter()
                .all(|value| value.is_finite() && *value >= -0.001 && *value <= 1.001);
            if inside_range && (first + second - 1.0).abs() < 0.01 {
                return Ok(second.clamp(0.0, 1.0));
            }
        }

        anyhow::bail!("ONNX model did not return a binary probability distribution")
    }

    fn preprocess_titanic(&self, input: &TitanicInput, metadata: &ModelMetadata) -> Result<Vec<f32>> {
        let age_median = imputer_median(metadata, "Age")?;
        let fare_median = imputer_median(metadata, "Fare")?;
        let embarked_fill = self.metadata_string(metadata, "embarked_fill")?.to_uppercase();

        let sex = input.sex.trim().to_lowercase();
        if sex != "male" && sex != "female" {
            anyhow::bail!("sex must be 'male' or 'female'");
        }
        if !(1..=3).contains(&input.pclass) {
            anyhow::bail!("pclass must be 1, 2 or 3");
        }

        let embarked = if input.embarked.trim().is_empty() {
            embarked_fill
        } else {
            input.embarked.trim().to_uppercase()
        };
        if !matches!(embarked.as_str(), "C" | "Q" | "S") {
            anyhow::bail!("embarked must be C, Q or S");
        }

        let mut features = Vec::with_capacity(metadata.feature_names.len());
        for name in &metadata.feature_names {
            let value = match name.as_str() {
                "Pclass" => input.pclass as f32,
                "Age" => finite_or(input.age, age_median)?,
                "SibSp" => input.sibsp as f32,
                "Parch" => input.parch as f32,
                "Fare" => finite_or(input.fare, fare_median)?,
                "Sex_male" => if sex == "male" { 1.0 } else { 0.0 },
                "Embarked_Q" => if embarked == "Q" { 1.0 } else { 0.0 },
                "Embarked_S" => if embarked == "S" { 1.0 } else { 0.0 },
                other => anyhow::bail!("unexpected Titanic feature in metadata: {other}"),
            };
            features.push(value);
        }

        apply_scaler(metadata, &mut features, "Titanic")?;
        Ok(features)
    }

    fn preprocess_diabetes(
        &self,
        input: &DiabetesInput,
        metadata: &ModelMetadata,
    ) -> Result<Vec<f32>> {
        let raw_values = [
            ("Pregnancies", input.pregnancies as f32),
            ("Glucose", input.glucose),
            ("BloodPressure", input.blood_pressure),
            ("SkinThickness", input.skin_thickness),
            ("Insulin", input.insulin),
            ("BMI", input.bmi),
            ("DiabetesPedigreeFunction", input.diabetes_pedigree),
            ("Age", input.age),
        ];

        for (name, value) in raw_values {
            if !value.is_finite() || value < 0.0 {
                anyhow::bail!("{name} must be a finite, non-negative number");
            }
        }

        let mut features = Vec::with_capacity(metadata.feature_names.len());
        for name in &metadata.feature_names {
            let raw = raw_values
                .iter()
                .find(|(raw_name, _)| raw_name == name)
                .map(|(_, value)| *value)
                .with_context(|| format!("unexpected Diabetes feature in metadata: {name}"))?;

            let value = if is_zero_as_missing(metadata, name) && raw == 0.0 {
                imputer_median(metadata, name)?
            } else {
                raw
            };
            features.push(value);
        }

        apply_scaler(metadata, &mut features, "Diabetes")?;
        Ok(features)
    }

    fn metadata_string<'a>(
        &self,
        metadata: &'a ModelMetadata,
        key: &str,
    ) -> Result<&'a str> {
        metadata
            .preprocessing
            .as_ref()
            .and_then(|preprocessing| preprocessing.get(key))
            .and_then(JsonValue::as_str)
            .with_context(|| format!("metadata.preprocessing.{key} is missing"))
    }

    pub fn get_model_info(&self, project_type: ProjectType) -> Result<ModelInfo> {
        match project_type {
            ProjectType::Titanic => self.build_model_info(
                ProjectType::Titanic,
                "Titanic Survival Predictor",
                "Predicts passenger survival from class, sex, age, family counts, fare and embarkation port.",
                self.titanic_metadata.as_ref(),
                self.titanic_session.is_some(),
                None,
            ),
            ProjectType::Diabetes => self.build_model_info(
                ProjectType::Diabetes,
                "Diabetes Classification Experiment",
                "Explores a binary classification model on the Pima Indians Diabetes dataset.",
                self.diabetes_metadata.as_ref(),
                self.diabetes_session.is_some(),
                Some(metadata_disclaimer(self.diabetes_metadata.as_ref())),
            ),
        }
    }

    fn build_model_info(
        &self,
        project_type: ProjectType,
        name: &str,
        description: &str,
        metadata: Option<&ModelMetadata>,
        loaded: bool,
        disclaimer: Option<String>,
    ) -> Result<ModelInfo> {
        if !loaded {
            return Err(anyhow::anyhow!(self.missing_model_message(
                project_type_label(&project_type)
            )));
        }
        let metadata = metadata.context("model metadata is not loaded")?;

        Ok(ModelInfo {
            project_type,
            name: name.to_string(),
            description: description.to_string(),
            model_type: "Random Forest (ONNX)".to_string(),
            model_version: metadata.model_version.clone(),
            features: metadata.feature_names.clone(),
            metrics: metadata.metrics.clone(),
            training_date: metadata.training_date.clone(),
            dataset_info: metadata.dataset_info.clone(),
            disclaimer,
        })
    }

    pub fn list_models(&self) -> Result<Vec<ModelInfo>> {
        let mut models = Vec::new();
        if self.titanic_session.is_some() && self.titanic_metadata.is_some() {
            models.push(self.get_model_info(ProjectType::Titanic)?);
        }
        if self.diabetes_session.is_some() && self.diabetes_metadata.is_some() {
            models.push(self.get_model_info(ProjectType::Diabetes)?);
        }
        Ok(models)
    }

    pub fn list_catalog(&self) -> Vec<ModelCatalogEntry> {
        vec![
            self.build_catalog_entry(
                ProjectType::Titanic,
                "Titanic Survival Predictor",
                "Predicts passenger survival from class, sex, age, family counts, fare and embarkation port.",
                self.titanic_metadata.as_ref(),
                self.titanic_session.is_some(),
                false,
            ),
            self.build_catalog_entry(
                ProjectType::Diabetes,
                "Diabetes Classification Experiment",
                "Explores a binary classification model on the Pima Indians Diabetes dataset.",
                self.diabetes_metadata.as_ref(),
                self.diabetes_session.is_some(),
                true,
            ),
        ]
    }

    fn build_catalog_entry(
        &self,
        project_type: ProjectType,
        name: &str,
        description: &str,
        metadata: Option<&ModelMetadata>,
        session_loaded: bool,
        medical: bool,
    ) -> ModelCatalogEntry {
        let ready = session_loaded && metadata.is_some();
        let status = if ready {
            "ready"
        } else if metadata.is_some() {
            "metadata_only"
        } else {
            "unavailable"
        }
        .to_string();

        let error = if ready {
            None
        } else {
            Some(self.missing_model_message(project_type_label(&project_type)))
        };
        let model_type = metadata
            .and_then(|metadata| metadata.model_config.as_ref())
            .and_then(|config| config.get("algorithm"))
            .and_then(JsonValue::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| "Random Forest (ONNX)".to_string());

        ModelCatalogEntry {
            project_type,
            name: name.to_string(),
            description: description.to_string(),
            model_type,
            model_version: metadata.map(|metadata| metadata.model_version.clone()),
            status,
            features: metadata
                .map(|metadata| metadata.feature_names.clone())
                .unwrap_or_default(),
            metrics: metadata.map(|metadata| metadata.metrics.clone()),
            training_date: metadata.map(|metadata| metadata.training_date.clone()),
            dataset_info: metadata.map(|metadata| metadata.dataset_info.clone()),
            disclaimer: if medical {
                Some(metadata_disclaimer(metadata))
            } else {
                None
            },
            error,
        }
    }
}

fn runtime_library_path() -> Result<PathBuf> {
    let file_name = if cfg!(target_os = "windows") {
        "onnxruntime.dll"
    } else if cfg!(target_os = "macos") {
        "libonnxruntime.dylib"
    } else {
        "libonnxruntime.so"
    };

    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("ORT_DYLIB_PATH") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(parent) = current_exe.parent() {
            candidates.push(parent.join("runtime").join(file_name));
            candidates.push(parent.join(file_name));
        }
    }
    if let Ok(current_dir) = std::env::current_dir() {
        candidates.push(current_dir.join("runtime").join(file_name));
        candidates.push(current_dir.join("src-tauri").join("runtime").join(file_name));
        candidates.push(current_dir.join(file_name));
    }

    for path in &candidates {
        if path.is_file() {
            return Ok(path.clone());
        }
    }

    let checked = candidates
        .iter()
        .map(|path| format!("  - {}", path.display()))
        .collect::<Vec<_>>()
        .join("\n");
    anyhow::bail!("could not find the ONNX Runtime library. Checked:\n{checked}")
}

fn runtime_environment() -> Result<Environment> {
    static ENVIRONMENT: OnceLock<Environment> = OnceLock::new();
    static ENVIRONMENT_LOCK: Mutex<()> = Mutex::new(());

    let _guard = ENVIRONMENT_LOCK
        .lock()
        .map_err(|error| anyhow::anyhow!("ONNX Runtime lock poisoned: {error}"))?;
    if let Some(environment) = ENVIRONMENT.get() {
        return Ok(environment.clone());
    }

    let library_path = runtime_library_path()?;
    if cfg!(target_os = "windows") {
        let providers_dll = library_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("onnxruntime_providers_shared.dll");
        if providers_dll.is_file() {
            ort::util::preload_dylib(&providers_dll)
                .context("could not preload onnxruntime_providers_shared.dll")?;
        }
    }
    let environment = ort::init_from(library_path)
        .map_err(|error| anyhow::anyhow!("could not load ONNX Runtime library: {error}"))?
        .with_name("mini-ai-lab-mini")
        .with_telemetry(false)
        .build()
        .context("could not initialize ONNX Runtime")?;
    ENVIRONMENT
        .set(environment.clone())
        .map_err(|_| anyhow::anyhow!("ONNX Runtime environment was initialized twice"))?;
    Ok(environment)
}

fn project_type_label(project_type: &ProjectType) -> &'static str {
    match project_type {
        ProjectType::Titanic => "Titanic",
        ProjectType::Diabetes => "Diabetes",
    }
}

fn metadata_disclaimer(metadata: Option<&ModelMetadata>) -> String {
    metadata
        .and_then(|metadata| metadata.disclaimer.clone())
        .unwrap_or_else(|| DISCLAIMER.to_string())
}

fn finite_or(value: f32, fallback: f32) -> Result<f32> {
    if value.is_finite() {
        Ok(value)
    } else {
        Ok(fallback)
    }
}

fn imputer_median(metadata: &ModelMetadata, column: &str) -> Result<f32> {
    let imputer = metadata
        .imputer
        .as_ref()
        .context("metadata.imputer is missing")?;
    let index = imputer
        .columns
        .iter()
        .position(|name| name == column)
        .with_context(|| format!("metadata.imputer has no median for {column}"))?;
    imputer
        .medians
        .get(index)
        .copied()
        .context("metadata.imputer.medians is shorter than columns")
}

fn is_zero_as_missing(metadata: &ModelMetadata, column: &str) -> bool {
    metadata
        .imputer
        .as_ref()
        .map(|imputer| imputer.columns.iter().any(|name| name == column))
        .unwrap_or(false)
}

fn apply_scaler(metadata: &ModelMetadata, features: &mut [f32], project: &str) -> Result<()> {
    let scaler = metadata
        .scaler
        .as_ref()
        .context("metadata.scaler is missing")?;
    if scaler.mean.len() != features.len() || scaler.scale.len() != features.len() {
        anyhow::bail!(
            "{project} scaler expects {} values but metadata describes {} means and {} scales",
            features.len(),
            scaler.mean.len(),
            scaler.scale.len()
        );
    }

    for (index, value) in features.iter_mut().enumerate() {
        let scale = scaler.scale[index];
        if !scale.is_finite() || scale <= 0.0 {
            anyhow::bail!("invalid scaler value at index {index}");
        }
        *value = (*value - scaler.mean[index]) / scale;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn models_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("models")
    }

    #[test]
    fn loads_local_onnx_models_and_returns_probabilities() {
        let mut engine = InferenceEngine::new(models_dir());

        let titanic = engine
            .predict_titanic(TitanicInput {
                pclass: 1,
                sex: "female".to_string(),
                age: 29.0,
                sibsp: 0,
                parch: 0,
                fare: 71.2833,
                embarked: "C".to_string(),
            })
            .expect("Titanic inference should succeed");

        let diabetes = engine
            .predict_diabetes(DiabetesInput {
                pregnancies: 1,
                glucose: 85.0,
                blood_pressure: 66.0,
                skin_thickness: 29.0,
                insulin: 0.0,
                bmi: 26.6,
                diabetes_pedigree: 0.351,
                age: 31.0,
            })
            .expect("Diabetes inference should succeed");

        println!(
            "Titanic: probability={:.6}, prediction={}",
            titanic.survival_probability, titanic.prediction
        );
        println!(
            "Diabetes: probability={:.6}, prediction={}",
            diabetes.diabetes_probability, diabetes.prediction
        );

        assert!((0.0..=1.0).contains(&titanic.survival_probability));
        assert!((0.0..=1.0).contains(&diabetes.diabetes_probability));
        assert!((0.0..=1.0).contains(&titanic.confidence));
        assert!((0.0..=1.0).contains(&diabetes.confidence));
        assert!(diabetes.disclaimer.contains("educational"));
    }

    #[test]
    fn metadata_feature_order_matches_rust_preprocessing() {
        let engine = InferenceEngine::new(models_dir());
        let metadata = engine.titanic_metadata.as_ref().expect("Titanic metadata");
        let features = engine
            .preprocess_titanic(
                &TitanicInput {
                    pclass: 3,
                    sex: "male".to_string(),
                    age: 22.0,
                    sibsp: 1,
                    parch: 0,
                    fare: 7.25,
                    embarked: "S".to_string(),
                },
                metadata,
            )
            .expect("Titanic preprocessing");

        assert_eq!(features.len(), metadata.feature_names.len());
        assert!(features.iter().all(|value| value.is_finite()));
    }
}
