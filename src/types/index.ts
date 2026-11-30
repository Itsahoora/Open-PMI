export type ProjectType = 'titanic' | 'diabetes';

export type Theme = 'retro' | 'fluent';

export type ModelStatus = 'ready' | 'metadata_only' | 'unavailable';

export interface TitanicInput {
  pclass: number;
  sex: 'male' | 'female';
  age: number;
  sibsp: number;
  parch: number;
  fare: number;
  embarked: 'C' | 'Q' | 'S';
}

export interface TitanicOutput {
  survival_probability: number;
  prediction: number;
  confidence: number;
}

export interface DiabetesInput {
  pregnancies: number;
  glucose: number;
  blood_pressure: number;
  skin_thickness: number;
  insulin: number;
  bmi: number;
  diabetes_pedigree: number;
  age: number;
}

export interface DiabetesOutput {
  diabetes_probability: number;
  prediction: number;
  confidence: number;
  disclaimer: string;
}

export interface ModelMetrics {
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc?: number;
  confusion_matrix: number[][];
}

export interface DatasetInfo {
  name: string;
  source: string;
  samples: number;
  features: number;
  target: string;
  description: string;
}

export interface ModelInfo {
  project_type: ProjectType;
  name: string;
  description: string;
  model_type: string;
  model_version?: string;
  features: string[];
  tags?: string[];
  metrics: ModelMetrics;
  training_date: string;
  dataset_info: DatasetInfo;
  disclaimer?: string;
}

export interface ModelCatalogEntry {
  project_type: ProjectType;
  name: string;
  description: string;
  model_type: string;
  model_version?: string;
  status: ModelStatus;
  features: string[];
  metrics?: Partial<ModelMetrics>;
  training_date?: string;
  dataset_info?: DatasetInfo;
  disclaimer?: string;
  error?: string;
}

export interface TrainingResult {
  success: boolean;
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  output_dir: string;
}

export interface Project {
  id: ProjectType;
  name: string;
  description: string;
  short_description: string;
  icon: string;
  color: string;
  tags: string[];
  route: string;
  coming_soon?: boolean;
}

export interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  route: string;
  badge?: string;
}

export interface PredictionFormProps {
  onPredict: (input: any) => Promise<void>;
  isLoading: boolean;
  result?: any;
  error?: string;
}

export interface MetricCardProps {
  label: string;
  value: string | number;
  change?: string;
  changeType?: 'positive' | 'negative' | 'neutral' | 'warning';
  icon?: React.ComponentType<{ className?: string }>;
}

export interface PanelProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}
