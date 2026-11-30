use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ProjectType {
    Titanic,
    Diabetes,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TitanicInput {
    pub pclass: u8,
    pub sex: String,
    pub age: f32,
    pub sibsp: u8,
    pub parch: u8,
    pub fare: f32,
    pub embarked: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TitanicOutput {
    pub survival_probability: f32,
    pub prediction: u8,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiabetesInput {
    pub pregnancies: u8,
    pub glucose: f32,
    pub blood_pressure: f32,
    pub skin_thickness: f32,
    pub insulin: f32,
    pub bmi: f32,
    pub diabetes_pedigree: f32,
    pub age: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiabetesOutput {
    pub diabetes_probability: f32,
    pub prediction: u8,
    pub confidence: f32,
    pub disclaimer: String,
}

/// Evaluation metrics forwarded verbatim from metadata.json.
/// Kept as raw JSON so nested values such as confusion_matrix survive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub project_type: ProjectType,
    pub name: String,
    pub description: String,
    pub model_type: String,
    pub model_version: String,
    pub features: Vec<String>,
    pub metrics: Value,
    pub training_date: String,
    pub dataset_info: DatasetInfo,
    pub disclaimer: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DatasetInfo {
    pub name: String,
    pub source: String,
    pub samples: usize,
    pub features: usize,
    pub target: String,
    pub description: String,
}

/// Shape of the metadata.json files written by the Python training scripts.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelMetadata {
    pub model_name: String,
    #[serde(default = "default_version")]
    pub model_version: String,
    pub feature_names: Vec<String>,
    pub target_name: String,
    pub metrics: Value,
    pub training_date: String,
    pub dataset_info: DatasetInfo,
    /// StandardScaler statistics, aligned with `feature_names` for numeric columns.
    pub scaler: Option<ScalerParams>,
    /// Median values used by SimpleImputer, aligned with `impute_columns`.
    #[serde(default)]
    pub imputer: Option<ImputerParams>,
    /// Raw preprocessing rules that cannot be inferred from the tensors alone.
    #[serde(default)]
    pub preprocessing: Option<Value>,
    #[serde(default)]
    pub disclaimer: Option<String>,
    /// Raw training configuration written by the Python scripts.
    #[serde(default)]
    pub model_config: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImputerParams {
    /// Column names whose missing values were replaced by the median.
    pub columns: Vec<String>,
    /// Median per column, same order as `columns`.
    pub medians: Vec<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScalerParams {
    pub mean: Vec<f32>,
    pub scale: Vec<f32>,
}

fn default_version() -> String {
    "1.0.0".to_string()
}

impl Default for TitanicInput {
    fn default() -> Self {
        Self {
            pclass: 3,
            sex: "male".to_string(),
            age: 30.0,
            sibsp: 0,
            parch: 0,
            fare: 32.0,
            embarked: "S".to_string(),
        }
    }
}

impl Default for DiabetesInput {
    fn default() -> Self {
        Self {
            pregnancies: 1,
            glucose: 120.0,
            blood_pressure: 70.0,
            skin_thickness: 20.0,
            insulin: 80.0,
            bmi: 25.0,
            diabetes_pedigree: 0.5,
            age: 35.0,
        }
    }
}
