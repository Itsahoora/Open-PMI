/**
 * Shared manifest contract twins (TypeScript).
 *
 * These functions mirror `crates/open-pmi-core` exactly:
 * `build_features` ↔ preprocess.rs, `interpretOutputs` ↔ output.rs,
 * `summarizeBinary` ↔ dataset.rs. Both runtimes rely on them, and the
 * vitest suite keeps them in lockstep with the documented contract.
 */

import type {
  ClassificationSummary,
  EvaluationRow,
  FeatureTransform,
  InputField,
  Manifest,
  Prediction,
} from '../types';

/** Minimal tensor shape used by the interpreter. */
export interface RawTensorLike {
  shape: number[];
  data: Float32Array | number[];
}

/** Error mirroring Rust's manifest validation failures. */
export class ContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContractError';
  }
}

/** Validate and coerce one raw input against its declared field. */
export function coerceInput(field: InputField, value: unknown): number | string | null {
  const missing =
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '');

  if (missing) {
    if (field.required) {
      throw new ContractError(`input '${field.name}' is required`);
    }
    return null;
  }

  if (field.kind === 'categorical') {
    if (typeof value !== 'string') {
      throw new ContractError(`input '${field.name}' must be a string`);
    }
    const text = value.trim().toLowerCase();
    const known = (field.options ?? []).some((option) => option.toLowerCase() === text);
    if (!known) {
      throw new ContractError(
        `input '${field.name}' does not allow value '${text}'; expected one of [${(field.options ?? []).join(', ')}]`,
      );
    }
    return text;
  }

  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) {
    throw new ContractError(`input '${field.name}' must be a number`);
  }
  if (field.kind === 'integer' && !Number.isInteger(number)) {
    throw new ContractError(`input '${field.name}' must be a whole number`);
  }
  if (field.min != null && number < field.min) {
    throw new ContractError(`input '${field.name}' must be >= ${field.min}`);
  }
  if (field.max != null && number > field.max) {
    throw new ContractError(`input '${field.name}' must be <= ${field.max}`);
  }
  return number;
}

/** Build the f32 feature vector from raw inputs, per the manifest. */
export function buildFeatures(manifest: Manifest, inputs: Record<string, unknown>): Float32Array {
  const byName = new Map<string, unknown>();
  for (const field of manifest.inputs) {
    byName.set(field.name, coerceInput(field, inputs[field.name]));
  }

  const features = new Float32Array(manifest.features.length);
  manifest.features.forEach((transform: FeatureTransform, index: number) => {
    const field = manifest.inputs.find((input) => input.name === transform.source);
    if (!field) {
      throw new ContractError(`feature '${transform.name}' references an unknown input`);
    }
    let value = byName.get(transform.source) ?? null;

    const fill = transform.fill ?? null;
    const when = fill?.when;
    const isZero = value === 0;
    if (fill && (value === null || (when === 'missing_or_zero' && isZero))) {
      const fillValue = fill.value;
      value =
        field.kind === 'categorical' ? String(fillValue).toLowerCase() : Number(fillValue);
    }
    if (value === null) {
      throw new ContractError(
        `source input '${transform.source}' is missing and feature '${transform.name}' has no fill rule`,
      );
    }

    let encoded: number;
    if (transform.encoding === 'identity') {
      encoded = Number(value);
      if (!Number.isFinite(encoded)) {
        throw new ContractError(`feature '${transform.name}' needs a numeric value`);
      }
    } else {
      const category = transform.encoding.one_hot.category.toLowerCase();
      encoded = String(value).toLowerCase() === category ? 1 : 0;
    }

    if (transform.scale) {
      const scale = transform.scale;
      if (!(scale.std > 0)) {
        throw new ContractError(`feature '${transform.name}' has an invalid scale`);
      }
      encoded = (encoded - scale.mean) / scale.std;
    }
    if (!Number.isFinite(encoded)) {
      throw new ContractError(`feature '${transform.name}' produced a non-finite value`);
    }
    features[index] = encoded;
  });

  return features;
}

/** Interpret raw float tensors into a prediction for one row. */
export function interpretOutputs(manifest: Manifest, tensors: RawTensorLike[], row = 0): Prediction {
  const outputs = manifest.outputs;
  if (outputs.kind === 'binary_probability') {
    const probabilities = probabilityRow(tensors, row, 2);
    const positiveIndex = outputs.positive_index;
    const threshold = outputs.threshold ?? 0.5;
    const positive = probabilities[positiveIndex];
    if (positive === undefined) {
      throw new ContractError('probability tensor is narrower than the positive class index');
    }
    const predicted = positive >= threshold ? 1 : 0;
    const labels = manifest.class_labels ?? {};
    return {
      predicted_class: predicted,
      predicted_label: predicted === 1 ? labels.positive ?? 'positive' : labels.negative ?? 'negative',
      probabilities,
      positive_probability: positive,
      value: null,
      confidence: Math.min(1, Math.max(0, Math.max(positive, 1 - positive))),
    };
  }
  if (outputs.kind === 'class_scores') {
    const probabilities = probabilityRow(tensors, row, outputs.class_count);
    let best = 0;
    probabilities.forEach((value, index) => {
      if (value > probabilities[best]) best = index;
    });
    const label = manifest.class_labels?.map?.[String(best)] ?? null;
    return {
      predicted_class: best,
      predicted_label: label,
      probabilities,
      positive_probability: null,
      value: null,
      confidence: Math.min(1, Math.max(0, probabilities[best])),
    };
  }
  const value = scalarRow(tensors, row);
  return {
    predicted_class: null,
    predicted_label: null,
    probabilities: null,
    positive_probability: null,
    value,
    confidence: Math.min(1, Math.abs(value)),
  };
}

function takeRow(tensor: RawTensorLike, row: number, columns: number): number[] | null {
  const data = tensor.data;
  const start = row * columns;
  const end = start + columns;
  if (end <= data.length) {
    return Array.from(data.slice(start, end));
  }
  if (columns === 1 && row < data.length) {
    return [data[row]];
  }
  return null;
}

function probabilityRow(tensors: RawTensorLike[], row: number, classes: number): number[] {
  for (const tensor of tensors) {
    const columns =
      tensor.shape.length === 2 && tensor.shape[1] > 0
        ? tensor.shape[1]
        : tensor.shape.length === 1 && tensor.shape[0] > 0
          ? 1
          : 0;
    if (columns === classes) {
      const values = takeRow(tensor, row, columns);
      if (values) {
        const sum = values.reduce((a, b) => a + b, 0);
        const inRange = values.every((v) => v >= -0.001 && v <= 1.001);
        if (inRange && Math.abs(sum - 1) < 0.05) {
          return values.map((v) => Math.min(1, Math.max(0, v)));
        }
      }
    }
  }
  if (classes === 2) {
    for (const tensor of tensors) {
      const columns = tensor.shape.length === 2 ? tensor.shape[1] : 0;
      if (columns === 1) {
        const values = takeRow(tensor, row, 1);
        if (values) {
          const p = values[0];
          if (p >= -0.001 && p <= 1.001) {
            const clamped = Math.min(1, Math.max(0, p));
            return [1 - clamped, clamped];
          }
        }
      }
    }
  }
  throw new ContractError(`no tensor matched a ${classes}-class probability layout`);
}

function scalarRow(tensors: RawTensorLike[], row: number): number {
  for (const tensor of tensors) {
    const columns = tensor.shape.length === 2 ? tensor.shape[1] : 0;
    if (columns === 1 && tensor.data.length > 0) {
      const values = takeRow(tensor, row, 1);
      if (values && Number.isFinite(values[0])) {
        return values[0];
      }
    }
  }
  const first = tensors[0]?.data?.[0];
  if (first !== undefined && Number.isFinite(first)) {
    return first;
  }
  throw new ContractError('no scalar tensor was produced');
}

/** Classification summary from actually-scored rows (core twin). */
export function summarizeBinary(rows: EvaluationRow[]): ClassificationSummary {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  let labeled = 0;
  const distribution: Record<string, number> = {};
  const pairs: Array<{ p: number; positive: boolean }> = [];

  for (const row of rows) {
    if (row.prediction !== undefined && row.prediction !== null) {
      const key = String(row.prediction);
      distribution[key] = (distribution[key] ?? 0) + 1;
    }
    const probability = row.positive_probability;
    const target = row.target;
    if (probability == null || target == null) continue;
    const targetPositive = target >= 0.5;
    const predictedPositive = probability >= 0.5;
    labeled += 1;
    if (predictedPositive && targetPositive) tp += 1;
    else if (predictedPositive && !targetPositive) fp += 1;
    else if (!predictedPositive && targetPositive) fn += 1;
    else tn += 1;
    pairs.push({ p: probability, positive: targetPositive });
  }

  const confusion = labeled > 0 ? [[tn, fp], [fn, tp]] : null;
  const accuracy = labeled > 0 ? (tp + tn) / labeled : null;
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 = precision != null && recall != null && precision + recall > 0
    ? (2 * precision * recall) / (precision + recall)
    : null;
  const { points, auc } = rocCurve(pairs);

  return {
    rows: rows.length,
    labeled_rows: labeled,
    accuracy,
    precision,
    recall,
    f1,
    confusion_matrix: confusion,
    roc_points: points,
    roc_auc: auc,
    prediction_distribution: distribution,
  };
}

/** ROC curve + AUC (core twin, thresholds at observed probabilities). */
export function rocCurve(pairs: Array<{ p: number; positive: boolean }>): {
  points: [number, number][];
  auc: number | null;
} {
  const positives = pairs.filter((pair) => pair.positive).length;
  const negatives = pairs.length - positives;
  if (positives === 0 || negatives === 0) return { points: [], auc: null };

  const sorted = [...pairs].sort((a, b) => b.p - a.p);
  const points: [number, number][] = [[0, 0]];
  let tp = 0;
  let fp = 0;
  for (const pair of sorted) {
    if (pair.positive) tp += 1;
    else fp += 1;
    points.push([fp / negatives, tp / positives]);
  }
  points.push([1, 1]);

  let auc = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i - 1];
    const [x2, y2] = points[i];
    auc += (x2 - x1) * ((y1 + y2) / 2);
  }
  return { points, auc };
}

/** Parse a CSV text into {columns, rows} with numeric inference. */
export function parseCsv(text: string): { columns: string[]; rows: Array<Record<string, string>> } {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return { columns: [], rows: [] };
  // Minimal RFC4180-style splitter honoring quoted commas.
  const split = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (quoted) {
        if (char === '"' && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else if (char === '"') {
          quoted = false;
        } else {
          current += char;
        }
      } else if (char === '"') {
        quoted = true;
      } else if (char === ',') {
        cells.push(current);
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
  };
  const columns = split(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const cells = split(line);
    const row: Record<string, string> = {};
    columns.forEach((column, index) => {
      row[column] = cells[index] ?? '';
    });
    return row;
  });
  return { columns, rows };
}

/** Parse a cell as float, returning null for empty/non-numeric. */
export function parseNumberCell(value: string | undefined): number | null {
  if (!value || value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Principal component analysis by power iteration with deflation.
 * Returns projections, per-component variance and the standardizer used.
 * Deterministic (no randomness) so both runtimes agree.
 */
export function computePca(
  matrix: number[][],
  componentCount: number,
  maxIterations = 128,
  tolerance = 1e-9,
): {
  means: number[];
  stds: number[];
  projections: number[][];
  explainedVariance: number[];
  loadings: number[][];
} {
  const rows = matrix.length;
  const columns = matrix[0]?.length ?? 0;
  if (rows === 0 || columns === 0) {
    return { means: [], stds: [], projections: [], explainedVariance: [], loadings: [] };
  }

  // Standardize columns.
  const means = Array.from({ length: columns }, (_, j) => {
    let sum = 0;
    for (let i = 0; i < rows; i += 1) sum += matrix[i][j];
    return sum / rows;
  });
  const stds = Array.from({ length: columns }, (_, j) => {
    let sum = 0;
    for (let i = 0; i < rows; i += 1) {
      const delta = matrix[i][j] - means[j];
      sum += delta * delta;
    }
    return Math.sqrt(sum / Math.max(1, rows - 1)) || 1;
  });
  const standardized = matrix.map((row) =>
    row.map((value, j) => (value - means[j]) / stds[j]),
  );

  // Power iteration on XᵀX for each component (deflation).
  const loadings: number[][] = [];
  const variances: number[] = [];
  let deflated = standardized.map((row) => [...row]);

  const totalVariance = columns; // standardized columns each contribute 1
  for (let component = 0; component < componentCount; component += 1) {
    let vector = Array.from({ length: columns }, (_, index) =>
      Math.sin(component * 2.7 + index * 1.3) + 0.5,
    );
    const normalize = (v: number[]): number[] => {
      const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
      return v.map((x) => x / norm);
    };
    vector = normalize(vector);

    for (let iteration = 0; iteration < maxIterations; iteration += 1) {
      // w = deflatedᵀ (deflated w)
      const next = new Array(columns).fill(0);
      for (let i = 0; i < rows; i += 1) {
        const row = deflated[i];
        let projection = 0;
        for (let j = 0; j < columns; j += 1) projection += row[j] * vector[j];
        for (let j = 0; j < columns; j += 1) next[j] += row[j] * projection;
      }
      const normalized = normalize(next);
      let delta = 0;
      for (let j = 0; j < columns; j += 1) delta += Math.abs(normalized[j] - vector[j]);
      vector = normalized;
      if (delta < tolerance) break;
    }

    // Projection and variance of this component.
    const projectionsColumn = deflated.map((row) =>
      row.reduce((sum, value, j) => sum + value * vector[j], 0),
    );
    const mean = projectionsColumn.reduce((a, b) => a + b, 0) / (rows || 1);
    const variance =
      projectionsColumn.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
      Math.max(1, rows - 1);

    loadings.push(vector);
    variances.push(variance);

    // Deflate: subtract the component from the working matrix.
    deflated = deflated.map((row, i) =>
      row.map((value, j) => value - projectionsColumn[i] * vector[j]),
    );
  }

  // Final projections on all components.
  const projections = standardized.map((row) => loadings.map((vector) =>
    row.reduce((sum, value, j) => sum + value * vector[j], 0),
  ));

  const explainedVariance = variances.map((v) => v / totalVariance);
  return { means, stds, projections, explainedVariance, loadings };
}
