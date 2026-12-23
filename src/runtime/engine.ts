/**
 * Engine companion provider — an optional local execution engine.
 *
 * Polar Observatory is local-first; the desktop app embeds its own
 * Python/ONNX pipeline. Some deployments prefer a dedicated companion
 * service (for example a GPU workstation or a shared lab machine). This
 * provider probes the configured engine over HTTP and reports honestly:
 *
 * * when no engine URL is configured it is never selected,
 * * when the probe fails the capability report says so,
 * * no functionality is silently emulated.
 *
 * The companion protocol is documented in docs/ARCHITECTURE.md.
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
} from '../types';
import { RuntimeError, type ImportPayload, type RuntimeProvider, type TrainingEvent, type UpdateChannel, type UpdateCheckResult } from './types';

export function configuredEngineUrl(): string | null {
  const url = typeof window !== 'undefined' ? window.localStorage.getItem('open-pmi-engine-url') : null;
  return url && url.trim() ? url.trim() : null;
}

export class EngineRuntimeProvider implements RuntimeProvider {
  readonly id = 'engine-companion' as const;

  private baseUrl: string;
  private reachable = false;

  constructor(baseUrl?: string) {
    const url = baseUrl ?? configuredEngineUrl();
    if (!url) {
      throw new RuntimeError('no engine URL configured', this.id);
    }
    this.baseUrl = url.replace(/\/+$/, '');
  }

  private async fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    if (!response.ok) {
      throw new RuntimeError(`engine responded ${response.status} on ${path}`, this.id);
    }
    return (await response.json()) as T;
  }

  private async probe(): Promise<boolean> {
    try {
      const health = await this.fetchJson<{ status: string }>('/health');
      this.reachable = health.status === 'ok';
      return this.reachable;
    } catch {
      this.reachable = false;
      return false;
    }
  }

  async capabilities(): Promise<RuntimeCapabilities> {
    const reachable = await this.probe();
    return {
      runtime: 'engine-companion',
      inference: reachable,
      inferenceBackend: 'Open-PMI companion engine (HTTP)',
      inferenceNotes: reachable
        ? [`connected to ${this.baseUrl}`]
        : [`no companion engine responded at ${this.baseUrl}`],
      nativeTraining: reachable,
      browserTraining: typeof Worker !== 'undefined',
      modelImport: reachable,
      experiments: reachable,
      desktopUpdates: false,
      engineCompanion: reachable,
      pythonDescription: reachable ? 'companion engine Python' : null,
    };
  }

  async registry(): Promise<RegistryEntry[]> {
    if (!(await this.probe())) {
      throw new RuntimeError('the companion engine is not reachable', this.id);
    }
    return this.fetchJson<RegistryEntry[]>('/models');
  }

  async loadModel(modelId: string): Promise<RegistryEntry> {
    return this.fetchJson<RegistryEntry>(`/models/${encodeURIComponent(modelId)}/load`, { method: 'POST' });
  }

  async unloadModel(modelId: string): Promise<RegistryEntry> {
    return this.fetchJson<RegistryEntry>(`/models/${encodeURIComponent(modelId)}/unload`, { method: 'POST' });
  }

  async runInference(modelId: string, inputs: Record<string, unknown>): Promise<InferenceResult> {
    return this.fetchJson<InferenceResult>(`/models/${encodeURIComponent(modelId)}/infer`, {
      method: 'POST',
      body: JSON.stringify({ inputs }),
    });
  }

  async evaluateModel(modelId: string, limit?: number): Promise<EvaluationRun> {
    return this.fetchJson<EvaluationRun>(`/models/${encodeURIComponent(modelId)}/evaluate`, {
      method: 'POST',
      body: JSON.stringify({ limit: limit ?? null }),
    });
  }

  async importPreview(payload: ImportPayload): Promise<ImportPreview> {
    return this.fetchJson<ImportPreview>('/models/import-preview', {
      method: 'POST',
      body: JSON.stringify({
        manifest: Array.from(payload.manifest),
        artifact: Array.from(payload.artifact),
      }),
    });
  }

  async importModel(payload: ImportPayload): Promise<ImportReport> {
    return this.fetchJson<ImportReport>('/models/import', {
      method: 'POST',
      body: JSON.stringify({
        manifest: Array.from(payload.manifest),
        artifact: Array.from(payload.artifact),
      }),
    });
  }

  async startTraining(spec: import('../types').TrainingSpec): Promise<string> {
    return this.fetchJson<string>('/training/jobs', {
      method: 'POST',
      body: JSON.stringify(spec),
    });
  }

  async cancelTraining(jobId: string): Promise<boolean> {
    return this.fetchJson<boolean>(`/training/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  }

  async listTraining(): Promise<TrainingJob[]> {
    return this.fetchJson<TrainingJob[]>('/training/jobs');
  }

  async clearFinishedTraining(): Promise<void> {
    await this.fetchJson<void>('/training/jobs/clear', { method: 'POST' });
  }

  async experiments(): Promise<ExperimentRecord[]> {
    return this.fetchJson<ExperimentRecord[]>('/experiments');
  }

  async diagnostics(): Promise<DiagnosticsReport | null> {
    if (!(await this.probe())) return null;
    return this.fetchJson<DiagnosticsReport>('/diagnostics');
  }

  onTrainingEvent(listener: (event: TrainingEvent) => void): () => void {
    // Engine events use server-sent events when the engine supports them.
    const source = new EventSource(`${this.baseUrl}/events`);
    source.onmessage = (message) => {
      try {
        listener(JSON.parse(message.data) as TrainingEvent);
      } catch {
        // Ignore malformed frames; the engine protocol is documented.
      }
    };
    return () => source.close();
  }

  async checkApplicationUpdate(_channel?: UpdateChannel): Promise<UpdateCheckResult> {
    // Companion deployments update the engine, not this shell.
    return { available: false };
  }

  async installApplicationUpdate(
    _onProgress?: (fraction: number) => void,
    _channel?: UpdateChannel,
  ): Promise<boolean> {
    return false;
  }

  async restartApplication(): Promise<boolean> {
    window.location.reload();
    return true;
  }

  async readDataset(name: string): Promise<string> {
    if (!(await this.probe())) {
      throw new RuntimeError('the companion engine is not reachable', this.id);
    }
    const dataset = await this.fetchJson<{ text: string }>(`/datasets/${encodeURIComponent(name)}`);
    return dataset.text;
  }
}
