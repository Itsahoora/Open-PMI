/**
 * Dataset Observatory state — loads a bundled dataset through the active
 * runtime provider, parses it, and computes the statistics the analysis
 * workspace visualizes. All computation happens locally from real data.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRuntime } from '../runtime/context';
import { computePca, parseCsv, parseNumberCell } from '../runtime/models';

export interface DatasetRow {
  [column: string]: string | number | null;
}

export interface DatasetStats {
  rows: number;
  columns: string[];
  numericColumns: string[];
  targetColumn: string | null;
  missingValues: Record<string, number>;
  /** Pearson correlation between numeric columns (real computation). */
  correlation: number[][];
  /** Column values per numeric column for histograms. */
  values: Record<string, number[]>;
}

export interface DatasetBundle {
  name: string;
  rows: DatasetRow[];
  stats: DatasetStats;
  pca: {
    projections: number[][];
    explainedVariance: number[];
    featureColumns: string[];
  };
}

export const BUNDLED_DATASETS = ['titanic.csv', 'diabetes.csv', 'iris-setosa.csv', 'wine-class.csv'] as const;

function detectTarget(columns: string[]): string | null {
  const normalized = columns.map((column) => column.toLowerCase());
  const preference = ['survived', 'outcome', 'target', 'label'];
  for (const candidate of preference) {
    const index = normalized.indexOf(candidate);
    if (index >= 0) return columns[index];
  }
  return null;
}

function pearson(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length);
  if (length < 2) return 0;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < length; i += 1) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= length;
  meanB /= length;
  let numerator = 0;
  let varianceA = 0;
  let varianceB = 0;
  for (let i = 0; i < length; i += 1) {
    const deltaA = a[i] - meanA;
    const deltaB = b[i] - meanB;
    numerator += deltaA * deltaB;
    varianceA += deltaA * deltaA;
    varianceB += deltaB * deltaB;
  }
  const denominator = Math.sqrt(varianceA * varianceB);
  return denominator === 0 ? 0 : numerator / denominator;
}

function analyze(rows: DatasetRow[], columns: string[]): DatasetStats {
  const sampleSize = Math.min(rows.length, 60);
  const numericColumns = columns.filter((column) => {
    let numeric = 0;
    let checked = 0;
    for (let i = 0; i < sampleSize; i += 1) {
      const value = rows[i]?.[column];
      if (value === undefined || value === null || value === '') continue;
      checked += 1;
      if (parseNumberCell(String(value)) !== null) numeric += 1;
    }
    return checked > 0 && numeric === checked;
  });

  const targetColumn = detectTarget(columns);
  const missingValues: Record<string, number> = {};
  const values: Record<string, number[]> = {};
  for (const column of columns) {
    let missing = 0;
    const columnValues: number[] = [];
    for (const row of rows) {
      const raw = row[column];
      if (raw === undefined || raw === null || String(raw).trim() === '') {
        missing += 1;
      } else if (numericColumns.includes(column)) {
        const parsed = parseNumberCell(String(raw));
        if (parsed !== null) columnValues.push(parsed);
      }
    }
    missingValues[column] = missing;
    values[column] = columnValues;
  }

  const correlation = numericColumns.map((columnA) =>
    numericColumns.map((columnB) => pearson(values[columnA], values[columnB])),
  );

  return {
    rows: rows.length,
    columns,
    numericColumns,
    targetColumn,
    missingValues,
    correlation,
    values,
  };
}

export function useDataset(name: (typeof BUNDLED_DATASETS)[number]) {
  const { provider } = useRuntime();
  const [bundle, setBundle] = useState<DatasetBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Sequence guard: when provider/dataset change quickly, only the
  // newest request may set state — a slow stale response would
  // otherwise overwrite the newer bundle.
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    if (!provider) return;
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const text = await provider.readDataset(name);
      if (seq !== requestSeq.current) return;
      const parsed = parseCsv(text);
      const rows: DatasetRow[] = parsed.rows.map((row) => {
        const typed: DatasetRow = {};
        for (const [column, value] of Object.entries(row)) {
          typed[column] = value === '' ? null : value;
        }
        return typed;
      });
      const stats = analyze(rows, parsed.columns);
      const featureColumns = stats.numericColumns.filter(
        (column) => column !== stats.targetColumn,
      );
      const matrix = rows.map((row) =>
        featureColumns.map((column) => parseNumberCell(String(row[column] ?? '')) ?? 0),
      );
      const pca = matrix.length > 0 ? computePca(matrix, 3) : null;
      setBundle({
        name,
        rows,
        stats,
        pca: {
          projections: pca?.projections ?? [],
          explainedVariance: pca?.explainedVariance ?? [],
          featureColumns,
        },
      });
    } catch (cause) {
      if (seq !== requestSeq.current) return;
      setError(String(cause));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [provider, name]);

  useEffect(() => {
    void load();
  }, [load]);

  return useMemo(
    () => ({ bundle, error, loading, reload: load }),
    [bundle, error, loading, load],
  );
}
