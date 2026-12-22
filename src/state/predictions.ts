/**
 * Prediction history — a small persisted store of REAL inference
 * records written by Model Studio. The Observatory reads it to show
 * "Recent predictions"; counts are never invented.
 *
 * Storage: localStorage (survives restarts), capped at LIMIT entries.
 * React access through useSyncExternalStore (React 18).
 */

import { useSyncExternalStore } from 'react';

export interface PredictionRecord {
  id: string;
  modelId: string;
  modelName: string;
  timestamp: number;
  inputs: Record<string, number | string>;
  label: string;
  /** 0–1, present only when the model genuinely provides probabilities. */
  confidence?: number;
}

const STORAGE_KEY = 'open-pmi-predictions';
const LIMIT = 40;

function isRecord(value: unknown): value is PredictionRecord {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<PredictionRecord>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.modelId === 'string' &&
    typeof candidate.modelName === 'string' &&
    typeof candidate.timestamp === 'number' &&
    typeof candidate.label === 'string'
  );
}

function load(): PredictionRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isRecord).slice(0, LIMIT);
  } catch {
    return [];
  }
}

let records: PredictionRecord[] = load();
const listeners = new Set<() => void>();

function persist(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Storage full or disabled: history stays in-memory for this session.
  }
}

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): PredictionRecord[] {
  return records;
}

/** Record a completed inference (called by Model Studio). */
export function recordPrediction(
  entry: Omit<PredictionRecord, 'id' | 'timestamp'>,
): PredictionRecord {
  const record: PredictionRecord = {
    ...entry,
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
  };
  records = [record, ...records].slice(0, LIMIT);
  persist();
  emit();
  return record;
}

export function clearPredictions(): void {
  records = [];
  persist();
  emit();
}

/** React hook — the live prediction history. */
export function usePredictions(): PredictionRecord[] {
  return useSyncExternalStore(subscribe, getSnapshot);
}
