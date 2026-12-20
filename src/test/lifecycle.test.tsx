/**
 * Retraining lifecycle regression tests (frontend half).
 *
 * The desktop backend reports training completion through the
 * `training://update` event. The runtime context must refresh the
 * registry when a job *succeeds*, so Model Studio immediately resolves
 * the freshly retrained model instead of a stale or broken entry — the
 * desktop-side reload used to tombstone just-retrained models (see
 * crates/open-pmi-core/src/registry.rs, read_model_entry).
 */

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RuntimeScope, useRuntime } from '../runtime/context';
import { createProvider } from '../runtime/detect';
import type { RegistryEntry } from '../types';
import type { RuntimeProvider, TrainingEvent } from '../runtime/types';

vi.mock('../runtime/detect', () => ({ createProvider: vi.fn() }));

function titanicEntry(version: string): RegistryEntry {
  return {
    manifest: {
      schema_version: 1,
      id: 'titanic',
      name: 'Titanic Survival Predictor',
      description: 'fixture',
      version,
      format: 'onnx',
      task: 'binary_classification',
      tags: [],
      inputs: [
        { name: 'pclass', label: 'Ticket class', kind: 'integer', required: true, min: 1, max: 3, default: 3 },
      ],
      features: [{ name: 'Pclass', source: 'pclass', encoding: 'identity' }],
      outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
      class_labels: { positive: 'Survived', negative: 'Did not survive' },
    },
    status: 'discovered',
    origin: 'fixture',
    artifact_size: 12,
    error: null,
    legacy: false,
  };
}

/** A provider harness whose registry content the test can retrain. */
function createHarness() {
  let listener: ((event: TrainingEvent) => void) | undefined;
  let version = '1.2.0';
  let registryCalls = 0;

  const provider: RuntimeProvider = {
    id: 'tauri-desktop',
    capabilities: async () => ({
      runtime: 'tauri-desktop',
      inference: true,
      inferenceBackend: 'fixture',
      inferenceNotes: [],
      nativeTraining: true,
      browserTraining: false,
      modelImport: true,
      experiments: true,
      desktopUpdates: false,
      engineCompanion: false,
      pythonDescription: null,
    }),
    registry: async () => {
      registryCalls += 1;
      return [titanicEntry(version)];
    },
    loadModel: async () => titanicEntry(version),
    unloadModel: async () => titanicEntry(version),
    runInference: vi.fn(),
    evaluateModel: vi.fn(),
    importPreview: vi.fn(),
    importModel: vi.fn(),
    startTraining: vi.fn(async () => 'job-1'),
    cancelTraining: vi.fn(async () => true),
    listTraining: vi.fn(async () => []),
    clearFinishedTraining: vi.fn(async () => undefined),
    experiments: vi.fn(async () => []),
    diagnostics: vi.fn(async () => null),
    onTrainingEvent: (next) => {
      listener = next;
      return () => {
        listener = undefined;
      };
    },
    checkApplicationUpdate: vi.fn(async () => ({ available: false })),
    installApplicationUpdate: vi.fn(async () => false),
    restartApplication: vi.fn(async () => true),
    readDataset: vi.fn(async () => ''),
  };

  return {
    provider,
    retrain: (nextVersion: string) => {
      version = nextVersion;
    },
    emit: (event: TrainingEvent) => {
      act(() => {
        listener?.(event);
      });
    },
    registryCalls: () => registryCalls,
  };
}

function RegistryProbe() {
  const { registry } = useRuntime();
  const entry = registry.find((item) => item.manifest.id === 'titanic');
  return <div data-testid="registry-version">{entry?.manifest.version ?? 'none'}</div>;
}

async function renderWithHarness() {
  const harness = createHarness();
  vi.mocked(createProvider).mockResolvedValue(harness.provider);
  render(
    <RuntimeScope>
      <RegistryProbe />
    </RuntimeScope>,
  );
  await waitFor(() => {
    expect(screen.getByTestId('registry-version').textContent).toBe('1.2.0');
  });
  return harness;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('retraining lifecycle (registry refresh)', () => {
  it('refreshes the registry when a training job succeeds, so Model Studio sees the retrained model', async () => {
    const harness = await renderWithHarness();
    const callsBefore = harness.registryCalls();

    // The backend finished retraining: a fresh manifest landed on disk.
    harness.retrain('2.0.0');
    harness.emit({ type: 'update', job_id: 'job-1', model_id: 'titanic', status: 'succeeded' });

    await waitFor(() => {
      expect(screen.getByTestId('registry-version').textContent).toBe('2.0.0');
    });
    expect(harness.registryCalls()).toBeGreaterThan(callsBefore);
  });

  it('does not refresh the registry for a failed training job', async () => {
    const harness = await renderWithHarness();
    const callsBefore = harness.registryCalls();

    harness.emit({ type: 'update', job_id: 'job-1', model_id: 'titanic', status: 'failed' });

    // The job list refreshes, but the registry must not be re-read.
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('registry-version').textContent).toBe('1.2.0');
    expect(harness.registryCalls()).toBe(callsBefore);
  });
});
