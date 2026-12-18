/**
 * Polar Observatory — shared domain types.
 *
 * These mirror the contracts in `crates/open-pmi-core` so the desktop
 * (Tauri) and browser runtimes exchange identically-shaped data. When a
 * field exists here but not in some runtime, the runtime reports it as
 * `null`/`undefined` honestly — never as an invented value.
 */

export type TaskKind = 'binary_classification' | 'multiclass_classification' | 'regression';
export type ArtifactFormat = 'onnx' | 'polar-lr-json';
export type InputKind = 'integer' | 'float' | 'categorical';
export type FillWhen = 'missing' | 'missing_or_zero';
export type ModelStatus = 'discovered' | 'loaded' | 'broken' | 'missing_artifact';

export interface InputField {
  name: string;
  label?: string | null;
  kind: InputKind;
  required: boolean;
  nullable?: boolean;
  min?: number | null;
  max?: number | null;
  options?: string[];
  default?: unknown;
  unit?: string | null;
}

export interface FillRule {
  when: FillWhen;
  value: number | string;
}

export type Encoding =
  | 'identity'
  | { one_hot: { category: string } };

export interface ScaleParams {
  mean: number;
  std: number;
}

export interface FeatureTransform {
  name: string;
  source: string;
  fill?: FillRule | null;
  encoding: Encoding;
  scale?: ScaleParams | null;
}

export type OutputSpec =
  | { kind: 'binary_probability'; positive_index: number; threshold?: number }
  | { kind: 'class_scores'; class_count: number }
  | { kind: 'regression' };

export interface ClassLabels {
  map?: Record<string, string>;
  positive?: string | null;
  negative?: string | null;
}

export interface CsvRef {
  file: string;
  column_map?: Record<string, string>;
  target_column?: string | null;
}

export interface ModelMetrics {
  accuracy?: number;
  precision?: number;
  recall?: number;
  f1_score?: number;
  roc_auc?: number;
  confusion_matrix?: number[][];
  [key: string]: unknown;
}

export interface DatasetRef {
  id: string;
  name: string;
  source?: string;
  samples?: number | null;
  target?: string | null;
  description?: string | null;
  csv?: CsvRef | null;
}

export interface ArtifactRef {
  path: string;
  sha256?: string | null;
  size_bytes?: number | null;
}

export interface Manifest {
  schema_version: number;
  id: string;
  name: string;
  description: string;
  version: string;
  author?: string | null;
  framework?: Record<string, unknown> | null;
  format: ArtifactFormat;
  task: TaskKind;
  tags: string[];
  dataset?: DatasetRef | null;
  inputs: InputField[];
  features: FeatureTransform[];
  outputs: OutputSpec;
  metrics?: Record<string, unknown> | null;
  training?: Record<string, unknown> | null;
  artifact?: ArtifactRef | null;
  class_labels?: ClassLabels;
  limitations?: string | null;
  disclaimer?: string | null;
  training_date?: string | null;
}

export interface RegistryEntry {
  manifest: Manifest;
  status: ModelStatus;
  origin: string;
  artifact_size?: number | null;
  error?: string | null;
  legacy?: boolean;
}

export interface Prediction {
  predicted_class?: number | null;
  predicted_label?: string | null;
  probabilities?: number[] | null;
  positive_probability?: number | null;
  value?: number | null;
  confidence: number;
}

export interface InferenceResult {
  model_id: string;
  elapsed_ms: number;
  prediction: Prediction;
  disclaimer?: string | null;
}

export interface ClassificationSummary {
  rows: number;
  labeled_rows: number;
  accuracy?: number | null;
  precision?: number | null;
  recall?: number | null;
  f1?: number | null;
  confusion_matrix?: number[][] | null;
  roc_points: [number, number][];
  roc_auc?: number | null;
  prediction_distribution: Record<string, number>;
}

export interface EvaluationRow {
  inputs: Record<string, unknown>;
  target?: number | null;
  prediction?: number | null;
  prediction_label?: string | null;
  probability?: number[] | null;
  positive_probability?: number | null;
}

export interface EvaluationRun {
  model_id: string;
  rows: EvaluationRow[];
  summary: ClassificationSummary;
  metrics_note?: string | null;
}

export type ExperimentStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';

export type LineageNode =
  | { kind: 'dataset'; id: string; label: string; parents?: string[]; meta?: unknown }
  | { kind: 'preprocessing'; id: string; label: string; parents: string[]; meta?: unknown }
  | { kind: 'training_run'; id: string; label: string; parents: string[]; meta?: unknown }
  | { kind: 'artifact'; id: string; label: string; parents: string[]; meta?: unknown }
  | { kind: 'evaluation'; id: string; label: string; parents: string[]; meta?: unknown }
  | { kind: 'registration'; id: string; label: string; parents: string[]; meta?: unknown };

export interface ExperimentRecord {
  id: string;
  model_id: string;
  model_name: string;
  model_version?: string | null;
  started_at: string;
  ended_at?: string | null;
  duration_ms: number;
  status: ExperimentStatus;
  environment: string;
  environment_details?: Record<string, unknown> | null;
  dataset?: Record<string, unknown> | null;
  config?: Record<string, unknown> | null;
  random_seed?: number | null;
  metrics?: Record<string, unknown> | null;
  artifact_hash?: string | null;
  lineage?: LineageNode[];
  log_tail?: string | null;
  error?: string | null;
}

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface TrainingJob {
  id: string;
  model_id: string;
  script?: string;
  status: JobStatus;
  started_at?: string | null;
  ended_at?: string | null;
  duration_ms?: number | null;
  exit_code?: number | null;
  progress_percent?: number | null;
  progress_step?: string | null;
  log_tail: string[];
  error?: string | null;
}

export interface TrainingSpec {
  model_id: string;
  script: string;
  dataset: string;
}

export interface ImportReport {
  model_id: string;
  version: string;
  task: string;
  format: string;
  artifact_sha256: string;
  artifact_size: number;
  installed_dir: string;
  replaced_existing: boolean;
  warnings: string[];
}

export interface ImportPreview {
  ok: boolean;
  manifest?: Manifest;
  warnings?: string[];
  computed_sha256?: string;
  artifact_size?: number;
  error?: string;
}

export interface RuntimeCapabilities {
  runtime: 'tauri-desktop' | 'browser' | 'engine-companion';
  /** Native or WASM/GPU model execution available right now. */
  inference: boolean;
  inferenceBackend: string;
  /** Backend-specific notes (e.g. "WebGPU available"). */
  inferenceNotes: string[];
  /** scikit-learn pipeline training through a local Python. */
  nativeTraining: boolean;
  /** Logistic-regression training inside a browser worker. */
  browserTraining: boolean;
  /** Model import supported (always true; mechanism differs). */
  modelImport: boolean;
  /** Durable experiment records supported. */
  experiments: boolean;
  /** Signed desktop updater available (desktop only). */
  desktopUpdates: boolean;
  /** Local engine companion connectivity. */
  engineCompanion: boolean;
  pythonDescription?: string | null;
}

export interface DiagnosticsReport {
  app_version: string;
  app_identifier: string;
  runtime: string;
  platform: string;
  arch: string;
  onnx_runtime: Record<string, unknown> & { available?: boolean };
  python?: Record<string, unknown>;
  training?: Record<string, unknown>;
  models?: Record<string, unknown>;
  storage?: Record<string, unknown>;
  datasets?: Array<Record<string, unknown>>;
  warnings?: string[];
}

export interface AppUpdateInfo {
  version: string;
  currentVersion: string;
  notes: string;
  pub_date?: string | null;
}

export interface DatasetText {
  name: string;
  text: string;
}

export const taskLabels: Record<TaskKind, string> = {
  binary_classification: 'Binary classification',
  multiclass_classification: 'Multiclass classification',
  regression: 'Regression',
};

export const formatLabels: Record<ArtifactFormat, string> = {
  onnx: 'ONNX',
  'polar-lr-json': 'Polar LR (JSON)',
};

/** Format bytes for display (localization handled by Intl in components). */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}
