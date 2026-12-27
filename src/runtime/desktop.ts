/**
 * Desktop runtime provider — Tauri 2.
 *
 * Wraps the command surface of `src-tauri/src/commands.rs` and the
 * updater/process plugin APIs. Every call maps a `false`-or-string error
 * from Rust onto a rejected promise; the UI shows the exact message.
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
import {
  RuntimeError,
  type ImportPayload,
  type RuntimeProvider,
  type TrainingEvent,
  type UpdateChannel,
  type UpdateCheckResult,
} from './types';

/** Shape of the `check_channel_update` / `install_channel_update`
 * Rust command payloads (src-tauri/src/updater.rs). */
interface ChannelUpdateReport {
  channel: string;
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_tag: string;
  release_url: string;
  release_name: string | null;
  release_notes: string | null;
  published_at: string | null;
  updater_manifest_url: string;
}

interface TauriEventApi {
  listen: (channel: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>;
}

interface TauriCoreApi {
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
}

async function core(): Promise<TauriCoreApi> {
  return import('@tauri-apps/api/core');
}

async function eventApi(): Promise<TauriEventApi> {
  return import('@tauri-apps/api/event');
}

export class DesktopRuntimeProvider implements RuntimeProvider {
  readonly id = 'tauri-desktop' as const;

  private listeners = new Set<(event: TrainingEvent) => void>();
  private unlistens: Array<() => void> = [];
  private wired = false;

  private async ensureEvents(): Promise<void> {
    if (this.wired) return;
    this.wired = true;
    const event = await eventApi();
    const channels: Array<[string, TrainingEvent['type']]> = [
      ['training://update', 'update'],
      ['training://progress', 'progress'],
      ['training://log', 'log'],
    ];
    for (const [channel, type] of channels) {
      const stop = await event.listen(channel, (e) => {
        const payload = e.payload as Record<string, unknown>;
        const base = {
          job_id: (payload.job_id as string | undefined) ?? undefined,
          model_id: (payload.model_id as string) ?? '',
        };
        let event: TrainingEvent;
        if (type === 'log') {
          event = { ...base, type: 'log', line: String(payload.line ?? '') };
        } else if (type === 'progress') {
          event = {
            ...base,
            type: 'progress',
            percent: payload.percent as number | undefined,
            step: payload.step as string | undefined,
          };
        } else {
          event = { ...base, type: 'update', status: payload.status as TrainingJob['status'] };
        }
        this.listeners.forEach((listener) => listener(event));
      });
      this.unlistens.push(stop);
    }
  }

  async capabilities(): Promise<RuntimeCapabilities> {
    const invoke = await core();
    const caps = await invoke.invoke<Record<string, unknown>>('runtime_capabilities');
    const diagnostics = await invoke
      .invoke<DiagnosticsReport | null>('diagnostics')
      .catch(() => null);
    return {
      runtime: 'tauri-desktop',
      inference: Boolean(caps.native_inference),
      inferenceBackend: 'ONNX Runtime (native)',
      inferenceNotes: diagnostics?.onnx_runtime?.available
        ? [String(diagnostics?.onnx_runtime?.status ?? 'ready')]
        : [String(diagnostics?.onnx_runtime?.status ?? 'runtime unavailable')],
      nativeTraining: Boolean(caps.native_training),
      browserTraining: false,
      modelImport: true,
      experiments: true,
      desktopUpdates: true,
      engineCompanion: Boolean(caps.engine_companion),
      pythonDescription: (caps.python as string | null) ?? null,
    };
  }

  async registry(): Promise<RegistryEntry[]> {
    const invoke = await core();
    return invoke.invoke<RegistryEntry[]>('registry_list');
  }

  async loadModel(modelId: string): Promise<RegistryEntry> {
    const invoke = await core();
    return this.map(invoke.invoke<RegistryEntry>('model_load', { modelId }));
  }

  async unloadModel(modelId: string): Promise<RegistryEntry> {
    const invoke = await core();
    return this.map(invoke.invoke<RegistryEntry>('model_unload', { modelId }));
  }

  async runInference(modelId: string, inputs: Record<string, unknown>): Promise<InferenceResult> {
    const invoke = await core();
    return this.map(invoke.invoke<InferenceResult>('run_inference', { modelId, inputs }));
  }

  async evaluateModel(modelId: string, limit?: number): Promise<EvaluationRun> {
    const invoke = await core();
    return this.map(invoke.invoke<EvaluationRun>('evaluate_model', { modelId, limit: limit ?? null }));
  }

  async importPreview(payload: ImportPayload): Promise<ImportPreview> {
    const invoke = await core();
    return this.map(
      invoke.invoke<ImportPreview>('model_import_preview', {
        payload: {
          manifest: Array.from(payload.manifest),
          artifact: Array.from(payload.artifact),
          sidecars: (payload.sidecars ?? []).map((sidecar) => ({
            name: sidecar.name,
            bytes: Array.from(sidecar.bytes),
          })),
        },
      }),
    );
  }

  async importModel(payload: ImportPayload): Promise<ImportReport> {
    const invoke = await core();
    return this.map(
      invoke.invoke<ImportReport>('model_import', {
        payload: {
          manifest: Array.from(payload.manifest),
          artifact: Array.from(payload.artifact),
          sidecars: (payload.sidecars ?? []).map((sidecar) => ({
            name: sidecar.name,
            bytes: Array.from(sidecar.bytes),
          })),
        },
      }),
    );
  }

  async startTraining(spec: TrainingSpec): Promise<string> {
    await this.ensureEvents();
    const invoke = await core();
    return this.map(invoke.invoke<string>('training_start', { spec }));
  }

  async cancelTraining(jobId: string): Promise<boolean> {
    const invoke = await core();
    return this.map(invoke.invoke<boolean>('training_cancel', { jobId }));
  }

  async listTraining(): Promise<TrainingJob[]> {
    const invoke = await core();
    return invoke.invoke<TrainingJob[]>('training_list');
  }

  async clearFinishedTraining(): Promise<void> {
    const invoke = await core();
    return this.map(invoke.invoke<void>('training_clear_finished'));
  }

  async experiments(): Promise<ExperimentRecord[]> {
    const invoke = await core();
    return invoke.invoke<ExperimentRecord[]>('experiments_list');
  }

  async diagnostics(): Promise<DiagnosticsReport | null> {
    const invoke = await core();
    return invoke.invoke<DiagnosticsReport>('diagnostics');
  }

  onTrainingEvent(listener: (event: TrainingEvent) => void): () => void {
    void this.ensureEvents();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async checkApplicationUpdate(channel?: UpdateChannel): Promise<UpdateCheckResult> {
    try {
      // The channel-aware Rust command resolves the actual GitHub
      // release for the channel (stable = latest non-prerelease,
      // development = latest -dev.N prerelease) and compares it with
      // the installed version using real semver ordering.
      const invoke = await core();
      const report = await invoke.invoke<ChannelUpdateReport>('check_channel_update', {
        channel: channel ?? 'stable',
      });
      if (!report.update_available) {
        return { available: false, version: report.latest_version };
      }
      return {
        available: true,
        version: report.latest_version,
        notes: [
          report.release_name ?? report.release_tag,
          report.published_at ? new Date(report.published_at).toLocaleDateString() : '',
          report.release_notes ?? '',
        ]
          .filter(Boolean)
          .join(' — '),
      };
    } catch (error) {
      return { available: false, error: String(error) };
    }
  }

  async installApplicationUpdate(
    onProgress?: (fraction: number) => void,
    channel?: UpdateChannel,
  ): Promise<boolean> {
    const invoke = await core();
    // Download/install progress arrives as channel-update-progress
    // events from Rust (received bytes / total bytes).
    const events = await eventApi();
    let received = 0;
    let total: number | null = null;
    const stop = await events.listen('channel-update-progress', (event) => {
      const progress = event.payload as { received?: number; total?: number | null };
      if (typeof progress.received === 'number') received = progress.received;
      if (typeof progress.total === 'number') total = progress.total;
      if (onProgress && total && total > 0) {
        onProgress(Math.min(1, received / total));
      }
    });
    try {
      // Errors from Rust carry precise, user-actionable messages (e.g.
      // "release vX has no signed updater manifest — the repository's
      // update signing keys are not configured yet"); they surface
      // verbatim, never as a silent false.
      await invoke.invoke('install_channel_update', { channel: channel ?? 'stable' });
      return true;
    } finally {
      stop();
    }
  }

  async restartApplication(): Promise<boolean> {
    const process = await import('@tauri-apps/plugin-process');
    await process.relaunch();
    return true;
  }

  async readDataset(name: string): Promise<string> {
    const invoke = await core();
    const dataset = await this.map(
      invoke.invoke<{ name: string; text: string }>('read_dataset', { name }),
    );
    return dataset.text;
  }

  private async map<T>(promise: Promise<T>): Promise<T> {
    try {
      return await promise;
    } catch (error) {
      throw new RuntimeError(String(error), this.id);
    }
  }
}
