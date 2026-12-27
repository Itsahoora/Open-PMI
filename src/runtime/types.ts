/**
 * Execution Kernel (web side) — runtime provider contract.
 *
 * Three providers implement this interface:
 *
 * * `DesktopRuntimeProvider` — Tauri, native ONNX Runtime + Python jobs,
 * * `BrowserRuntimeProvider` — ONNX Runtime Web (WASM/WebGPU), worker
 *   training, IndexedDB model registry,
 * * `EngineRuntimeProvider` — an optional local companion engine
 *   reached over HTTP, probed honestly and reported as unavailable when
 *   not configured.
 *
 * The UI never branches on `window.__TAURI__` itself; it consumes this
 * contract and the capability report.
 */

import type {
  DiagnosticsReport,
  EvaluationRun,
  ExperimentRecord,
  ImportPreview,
  ImportReport,
  InferenceResult,
  RegistryEntry,
  RuntimeCapabilities,
  TrainingJob,
  TrainingSpec,
} from '../types';

export interface ImportPayload {
  manifest: Uint8Array;
  artifact: Uint8Array;
  sidecars?: Array<{ name: string; bytes: Uint8Array }>;
}

export interface UpdateCheckResult {
  available: boolean;
  version?: string;
  notes?: string;
  error?: string;
}

/** Desktop release channel for the in-app updater. `stable` tracks the
 * latest non-prerelease (main), `development` the latest `-dev.N`
 * prerelease (dev). Web/PWA builds ignore the channel entirely. */
export type UpdateChannel = 'stable' | 'development';

export interface RuntimeProvider {
  readonly id: RuntimeCapabilities['runtime'];
  capabilities(): Promise<RuntimeCapabilities>;
  registry(): Promise<RegistryEntry[]>;
  loadModel(modelId: string): Promise<RegistryEntry>;
  unloadModel(modelId: string): Promise<RegistryEntry>;
  runInference(modelId: string, inputs: Record<string, unknown>): Promise<InferenceResult>;
  evaluateModel(modelId: string, limit?: number): Promise<EvaluationRun>;
  importPreview(payload: ImportPayload): Promise<ImportPreview>;
  importModel(payload: ImportPayload): Promise<ImportReport>;
  startTraining(spec: TrainingSpec): Promise<string>;
  cancelTraining(jobId: string): Promise<boolean>;
  listTraining(): Promise<TrainingJob[]>;
  clearFinishedTraining(): Promise<void>;
  experiments(): Promise<ExperimentRecord[]>;
  diagnostics(): Promise<DiagnosticsReport | null>;
  /** Training progress/log subscription; returns an unsubscribe. */
  onTrainingEvent(listener: (event: TrainingEvent) => void): () => void;
  checkApplicationUpdate(channel?: UpdateChannel): Promise<UpdateCheckResult>;
  installApplicationUpdate(onProgress?: (fraction: number) => void, channel?: UpdateChannel): Promise<boolean>;
  restartApplication(): Promise<boolean>;
  readDataset(name: string): Promise<string>;
}

export type TrainingEvent =
  | { type: 'update'; job_id?: string; model_id: string; status: TrainingJob['status'] }
  | { type: 'progress'; job_id?: string; model_id: string; percent?: number; step?: string }
  | { type: 'log'; job_id?: string; model_id: string; line: string };

/** Errors thrown by providers, surfaced to the UI verbatim. */
export class RuntimeError extends Error {
  constructor(
    message: string,
    readonly provider: RuntimeProvider['id'],
  ) {
    super(message);
    this.name = 'RuntimeError';
  }
}
