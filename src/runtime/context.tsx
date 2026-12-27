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
  }, [refreshRegistry, refreshExperiments, refreshJobs]);

  // Boot: create the provider, wire training events, initial refresh.
  // Training events (log lines / progress ticks) can arrive dozens of
  // times per second during a real training run; applying each one as
  // its own setState re-rendered the whole workstation per line. They
  // are coalesced here into one committed update per flush window.
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;

    const pendingLogs = new Map<string, string[]>();
    const pendingProgress = new Map<string, { percent?: number; step?: string }>();
    let flushTimer: number | null = null;

    const flush = () => {
      flushTimer = null;
      if (disposed) return;
      setJobs((previous) => {
        let next = previous;
        for (const [modelId, lines] of pendingLogs) {
          const job = next.find((candidate) => candidate.model_id === modelId);
          if (!job) continue;
          next =
            next === previous ? [...previous] : next;
          next[next.indexOf(job)] = {
            ...job,
            log_tail: [...job.log_tail, ...lines].slice(-40),
          };
        }
        for (const [modelId, progress] of pendingProgress) {
          const job = next.find((candidate) => candidate.model_id === modelId);
          if (!job) continue;
          if (next === previous) next = [...previous];
          next[next.indexOf(job)] = {
            ...job,
            progress_percent: progress.percent ?? job.progress_percent,
            progress_step: progress.step ?? job.progress_step,
          };
        }
        return next === previous ? previous : next;
      });
      pendingLogs.clear();
      pendingProgress.clear();
    };

    const scheduleFlush = () => {
      if (flushTimer === null) {
        flushTimer = window.setTimeout(flush, 200);
      }
    };

    (async () => {
      try {
        const created = await createProvider();
        if (disposed) return;
        providerRef.current = created;
        setProvider(created);
        // Single capability fetch at boot (the provider memoizes it).
        setCapabilities(await created.capabilities());
        await refresh();
        setReady(true);

        const stop = created.onTrainingEvent((event: TrainingEvent) => {
          if (event.type === 'log') {
            const lines = pendingLogs.get(event.model_id) ?? [];
            lines.push(event.line);
            pendingLogs.set(event.model_id, lines);
            scheduleFlush();
          } else if (event.type === 'progress') {
            pendingProgress.set(event.model_id, {
              percent: event.percent ?? pendingProgress.get(event.model_id)?.percent,
              step: event.step ?? pendingProgress.get(event.model_id)?.step,
            });
            scheduleFlush();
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
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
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
