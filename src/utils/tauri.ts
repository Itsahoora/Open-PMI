import { invoke } from '@tauri-apps/api/core';
import type {
  DiabetesInput,
  DiabetesOutput,
  ModelCatalogEntry,
  ModelInfo,
  ProjectType,
  TitanicInput,
  TitanicOutput,
  TrainingResult,
} from '../types';

export type { TrainingResult };

export async function predictTitanic(input: TitanicInput): Promise<TitanicOutput> {
  return invoke('predict_titanic', { input });
}

export async function predictDiabetes(input: DiabetesInput): Promise<DiabetesOutput> {
  return invoke('predict_diabetes', { input });
}

export async function getModelInfo(projectType: ProjectType): Promise<ModelInfo> {
  return invoke('get_model_info', { projectType });
}

export async function listAvailableModels(): Promise<ModelInfo[]> {
  return invoke('list_available_models');
}

export async function listModelCatalog(): Promise<ModelCatalogEntry[]> {
  return invoke('list_model_catalog');
}

export async function runTraining(
  project: 'titanic' | 'diabetes'
): Promise<TrainingResult> {
  return invoke('run_training', { project });
}

export async function checkPythonAvailable(): Promise<boolean> {
  return invoke('check_python_available');
}

/** Kept for compatibility; locale-aware formatting lives in src/i18n. */
export function formatProbability(prob: number): string {
  return `${(prob * 100).toFixed(1)}%`;
}

/** Kept for compatibility; forms now use localized labels. */
export function getPredictionLabel(projectType: ProjectType, prediction: number): string {
  if (projectType === 'titanic') {
    return prediction === 1 ? 'Survived' : 'Did Not Survive';
  }
  return prediction === 1 ? 'Predicted class 1' : 'Predicted class 0';
}

export function getPredictionColor(
  projectType: ProjectType,
  prediction: number
): 'success' | 'danger' | 'warning' {
  if (projectType === 'titanic') {
    return prediction === 1 ? 'success' : 'danger';
  }
  return prediction === 1 ? 'warning' : 'success';
}
