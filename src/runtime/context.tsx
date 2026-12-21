/**
 * Runtime context — the single application-wide handle on the active
 * runtime provider. Components never detect Tauri themselves; they use
 * `useRuntime()` and its capability report.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  ExperimentRecord,
  RegistryEntry,
  RuntimeCapabilities,
  TrainingJob,
} from '../types';
import { createProvider } from './detect';
import { RuntimeError, type RuntimeProvider, type TrainingEvent } from './types';

interface RuntimeContextValue {
  provider: RuntimeProvider | null;
  ready: boolean;
  error: string | null;
  capabilities: RuntimeCapabilities | null;
  registry: RegistryEntry[];
  experiments: ExperimentRecord[];
  jobs: TrainingJob[];
  /** Re-fetch registry + capabilities + experiments. */
  refresh: () => Promise<void>;
  /** Refresh only the registry (after load/unload/import). */
  refreshRegistry: () => Promise<void>;
  refreshExperiments: () => Promise<void>;
}

const RuntimeContext = createContext<RuntimeContextValue | undefined>(undefined);

export function RuntimeScope({ children }: { children: React.ReactNode }) {
  const [provider, setProvider] = useState<RuntimeProvider | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<RuntimeCapabilities | null>(null);
  const [registry, setRegistry] = useState<RegistryEntry[]>([]);
  const [experiments, setExperiments] = useState<ExperimentRecord[]>([]);
  const [jobs, setJobs] = useState<TrainingJob[]>([]);
  const providerRef = useRef<RuntimeProvider | null>(null);

  const refreshRegistry = useCallback(async () => {
    const active = providerRef.current;
    if (!active) return;
    try {
      const next = await active.registry();
      setRegistry(next);
    } catch (cause) {
      if (cause instanceof RuntimeError || cause instanceof Error) {
        setError(cause.message);
      }
    }
  }, []);

  const refreshExperiments = useCallback(async () => {
    const active = providerRef.current;
    if (!active) return;
    try {
      setExperiments(await active.experiments());
    } catch {
      setExperiments([]);
    }
  }, []);

  const refreshJobs = useCallback(async () => {
    const active = providerRef.current;
    if (!active) return;
    try {
      setJobs(await active.listTraining());
    } catch {
      setJobs([]);
    }
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([refreshRegistry(), refreshExperiments(), refreshJobs()]);
    const active = providerRef.current;
    if (active) {
      try {
        setCapabilities(await active.capabilities());
      } catch (cause) {
        setError(String(cause));
      }
    }
  }, [refreshRegistry, refreshExperiments, refreshJobs]);

  // Boot: create the provider, wire training events, initial refresh.
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    (async () => {
      try {
        const created = await createProvider();
        if (disposed) return;
        providerRef.current = created;
        setProvider(created);
        setCapabilities(await created.capabilities());
        await refresh();
        setReady(true);

        const stop = created.onTrainingEvent((event: TrainingEvent) => {
          if (event.type === 'log') {
            setJobs((previous) =>
              previous.map((job) =>
                job.model_id === event.model_id
                  ? {
                      ...job,
                      log_tail: [...job.log_tail, event.line].slice(-40),
                    }
                  : job,
              ),
            );
          } else if (event.type === 'progress') {
            setJobs((previous) =>
              previous.map((job) =>
                job.model_id === event.model_id
                  ? {
                      ...job,
                      progress_percent: event.percent ?? job.progress_percent,
                      progress_step: event.step ?? job.progress_step,
                    }
                  : job,
              ),
            );
          } else if (event.type === 'update') {
            void refreshJobs();
            void refreshExperiments();
            if (event.status === 'succeeded') {
              void refreshRegistry();
            }
          }
        });
        // Assign immediately: a remount/unmount that races the awaits
        // must not leave the listener (or the engine provider's
        // EventSource) subscribed forever.
        if (disposed) {
          stop();
        } else {
          unsubscribe = stop;
        }
      } catch (cause) {
        if (!disposed) {
          setError(String(cause));
          setReady(true);
        }
      }
    })();

    return () => {
      disposed = true;
      unsubscribe?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo<RuntimeContextValue>(
    () => ({
      provider,
      ready,
      error,
      capabilities,
      registry,
      experiments,
      jobs,
      refresh,
      refreshRegistry,
      refreshExperiments,
    }),
    [provider, ready, error, capabilities, registry, experiments, jobs, refresh, refreshRegistry, refreshExperiments],
  );

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

export function useRuntime(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error('useRuntime must be used inside RuntimeScope');
  return context;
}

export function useActiveModel(modelId: string | null): RegistryEntry | null {
  const { registry } = useRuntime();
  return useMemo(
    () => (modelId ? registry.find((entry) => entry.manifest.id === modelId) ?? null : null),
    [registry, modelId],
  );
}
