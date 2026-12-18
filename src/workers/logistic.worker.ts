/**
 * Browser training worker — logistic regression via batch gradient descent.
 *
 * This is a real trainer: it reads a dataset + feature spec, splits
 * train/hold-out deterministically, standardizes, runs gradient descent
 * with L2 regularization, and computes honest hold-out metrics. The
 * resulting weights become a `polar-lr-json` artifact executed by the
 * browser runtime provider's evaluator — never presented as an ONNX model.
 *
 * Messages in:
 *  { type: 'train', dataset: {columns, rows}, targetColumn, featureColumns, options }
 * Messages out:
 *  { type: 'progress', percent, step, detail }
 *  { type: 'done', weights, bias, scaler, metrics, iterations, featureNames }
 *  { type: 'error', message }
 */

interface TrainRequest {
  type: 'train';
  dataset: { columns: string[]; rows: Array<Record<string, string>> };
  targetColumn: string;
  featureColumns: string[];
  options?: {
    learningRate?: number;
    iterations?: number;
    l2?: number;
    holdout?: number;
    seed?: number;
  };
}

export interface WorkerWeights {
  featureNames: string[];
  weights: number[];
  bias: number;
  scaler: { mean: number[]; std: number[] };
}

export interface WorkerMetrics {
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  roc_auc: number;
  confusion_matrix: number[][];
}

const DEFAULTS = {
  learningRate: 0.5,
  iterations: 400,
  l2: 0.001,
  holdout: 0.2,
  seed: 42,
};

/** Deterministic split via a mulberry32 PRNG so runs are reproducible. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseNumber(value: string | undefined): number {
  if (!value) return NaN;
  const parsed = Number(value);
  return parsed;
}

function sigmoid(value: number): number {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function aucOf(pairs: Array<{ p: number; positive: boolean }>): number | null {
  const positives = pairs.filter((pair) => pair.positive).length;
  const negatives = pairs.length - positives;
  if (!positives || !negatives) return null;
  const sorted = [...pairs].sort((a, b) => b.p - a.p);
  let tp = 0;
  let fp = 0;
  let auc = 0;
  let lastFpr = 0;
  let lastTpr = 0;
  for (const pair of sorted) {
    if (pair.positive) tp += 1;
    else fp += 1;
    const fpr = fp / negatives;
    const tpr = tp / positives;
    auc += (fpr - lastFpr) * ((tpr + lastTpr) / 2);
    lastFpr = fpr;
    lastTpr = tpr;
  }
  return auc;
}

function train(request: TrainRequest): void {
  const options = { ...DEFAULTS, ...request.options };
  const { dataset, targetColumn, featureColumns } = request;
  const rows = dataset.rows;
  if (rows.length === 0) throw new Error('the dataset is empty');

  const matrix: number[][] = [];
  const targets: number[] = [];
  let skipped = 0;
  for (const row of rows) {
    const features = featureColumns.map((column) => parseNumber(row[column]));
    if (features.some((value) => !Number.isFinite(value))) {
      skipped += 1;
      continue;
    }
    const target = parseNumber(row[targetColumn]);
    if (!Number.isFinite(target) || (target !== 0 && target !== 1)) {
      skipped += 1;
      continue;
    }
    matrix.push(features);
    targets.push(target);
  }
  if (matrix.length < 20) throw new Error('not enough usable rows for training');

  // Deterministic shuffle + hold-out split.
  const random = mulberry32(options.seed);
  const indices = matrix.map((_, index) => index);
  for (let i = indices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const holdoutCount = Math.max(1, Math.round(matrix.length * options.holdout));
  const testIndices = new Set(indices.slice(0, holdoutCount));
  const trainX: number[][] = [];
  const trainY: number[] = [];
  const testX: number[][] = [];
  const testY: number[] = [];
  matrix.forEach((row, index) => {
    if (testIndices.has(index)) {
      testX.push(row);
      testY.push(targets[index]);
    } else {
      trainX.push(row);
      trainY.push(targets[index]);
    }
  });

  postMessage({ type: 'progress', percent: 15, step: 'split', detail: `${trainX.length} train / ${testX.length} hold-out` });

  // Standardize on the train split only.
  const width = featureColumns.length;
  const mean = new Array(width).fill(0);
  const std = new Array(width).fill(0);
  for (let j = 0; j < width; j += 1) {
    let sum = 0;
    for (let i = 0; i < trainX.length; i += 1) sum += trainX[i][j];
    mean[j] = sum / trainX.length;
    let variance = 0;
    for (let i = 0; i < trainX.length; i += 1) variance += (trainX[i][j] - mean[j]) ** 2;
    std[j] = Math.sqrt(variance / Math.max(1, trainX.length - 1)) || 1;
  }
  const standardize = (rows: number[][]): number[][] =>
    rows.map((row) => row.map((value, j) => (value - mean[j]) / std[j]));
  const xTrain = standardize(trainX);
  const xTest = standardize(testX);

  postMessage({ type: 'progress', percent: 25, step: 'preprocess', detail: 'standardized on the train split' });

  // Batch gradient descent with L2 regularization.
  const weights = new Array(width).fill(0);
  let bias = 0;
  const iterations = options.iterations;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const gradients = new Array(width).fill(0);
    let biasGradient = 0;
    for (let i = 0; i < xTrain.length; i += 1) {
      const row = xTrain[i];
      let z = bias;
      for (let j = 0; j < width; j += 1) z += row[j] * weights[j];
      const error = sigmoid(z) - trainY[i];
      for (let j = 0; j < width; j += 1) gradients[j] += error * row[j];
      biasGradient += error;
    }
    const scale = options.learningRate / xTrain.length;
    for (let j = 0; j < width; j += 1) {
      weights[j] -= scale * (gradients[j] + options.l2 * weights[j]);
    }
    bias -= scale * biasGradient;
    if (iteration % 50 === 0 || iteration === iterations - 1) {
      const percent = 25 + Math.round(((iteration + 1) / iterations) * 60);
      postMessage({
        type: 'progress',
        percent,
        step: 'train',
        detail: `iteration ${iteration + 1}/${iterations}`,
      });
    }
  }

  postMessage({ type: 'progress', percent: 90, step: 'evaluate', detail: 'scoring the hold-out split' });

  // Honest hold-out metrics.
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const pairs: Array<{ p: number; positive: boolean }> = [];
  for (let i = 0; i < xTest.length; i += 1) {
    const row = xTest[i];
    let z = bias;
    for (let j = 0; j < width; j += 1) z += row[j] * weights[j];
    const probability = sigmoid(z);
    const prediction = probability >= 0.5 ? 1 : 0;
    if (prediction === 1 && testY[i] === 1) tp += 1;
    else if (prediction === 1 && testY[i] === 0) fp += 1;
    else if (prediction === 0 && testY[i] === 1) fn += 1;
    else tn += 1;
    pairs.push({ p: probability, positive: testY[i] === 1 });
  }
  const accuracy = (tp + tn) / (testY.length || 1);
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const rocAuc = aucOf(pairs) ?? 0;

  postMessage({ type: 'progress', percent: 100, step: 'done', detail: `${skipped} unusable rows skipped` });
  postMessage({
    type: 'done',
    weights: { featureNames: [...featureColumns], weights, bias, scaler: { mean, std } },
    metrics: {
      accuracy,
      precision,
      recall,
      f1_score: f1,
      roc_auc: rocAuc,
      confusion_matrix: [[tn, fp], [fn, tp]],
    },
    iterations,
    skipped,
    holdoutRows: testY.length,
    trainRows: trainY.length,
  });
}

self.onmessage = (event: MessageEvent<TrainRequest>) => {
  const request = event.data;
  if (request.type !== 'train') return;
  try {
    train(request);
  } catch (error) {
    postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
