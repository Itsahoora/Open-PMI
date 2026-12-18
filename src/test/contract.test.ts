import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  buildFeatures,
  coerceInput,
  ContractError,
  interpretOutputs,
  parseCsv,
  parseNumberCell,
  summarizeBinary,
  rocCurve,
  computePca,
  type RawTensorLike,
} from '../runtime/models';
import type { Manifest } from '../types';
import { validateManifestContract } from '../runtime/browser';

const demoManifest: Manifest = {
  schema_version: 1,
  id: 'demo',
  name: 'Demo',
  description: '',
  version: '1.0.0',
  author: null,
  framework: null,
  format: 'onnx',
  task: 'binary_classification',
  tags: [],
  dataset: null,
  inputs: [
    {
      name: 'size',
      label: 'Size',
      kind: 'float',
      required: true,
      min: 0,
      max: 100,
      options: [],
      default: 10,
    },
    {
      name: 'color',
      label: 'Color',
      kind: 'categorical',
      required: true,
      options: ['red', 'blue'],
      default: 'red',
    },
    {
      name: 'optional_age',
      label: 'Age',
      kind: 'float',
      required: false,
      nullable: true,
      options: [],
      default: null,
    },
  ],
  features: [
    {
      name: 'size',
      source: 'size',
      fill: { when: 'missing_or_zero', value: 50 },
      encoding: 'identity',
      scale: { mean: 10, std: 5 },
    },
    {
      name: 'color_blue',
      source: 'color',
      encoding: { one_hot: { category: 'blue' } },
      scale: null,
    },
    {
      name: 'age_filled',
      source: 'optional_age',
      fill: { when: 'missing', value: 30 },
      encoding: 'identity',
      scale: null,
    },
  ],
  outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
  metrics: null,
  training: null,
  artifact: { path: 'model.onnx', sha256: 'a'.repeat(64) },
  class_labels: { map: { 0: 'No', 1: 'Yes' }, positive: 'Yes', negative: 'No' },
  limitations: null,
  disclaimer: null,
  training_date: null,
};

describe('coerceInput', () => {
  it('accepts integers and floats within range', () => {
    expect(coerceInput(demoManifest.inputs[0], 42)).toBe(42);
    expect(coerceInput(demoManifest.inputs[0], '42.5')).toBe(42.5);
  });

  it('rejects out-of-range values', () => {
    expect(() => coerceInput(demoManifest.inputs[0], 500)).toThrow(ContractError);
  });

  it('rejects unknown categories (case-insensitive allowlist)', () => {
    expect(coerceInput(demoManifest.inputs[1], 'BLUE')).toBe('blue');
    expect(() => coerceInput(demoManifest.inputs[1], 'green')).toThrow(ContractError);
  });

  it('treats empty strings as missing', () => {
    expect(coerceInput(demoManifest.inputs[2], '')).toBeNull();
    expect(() => coerceInput(demoManifest.inputs[0], '')).toThrow(ContractError);
  });
});

describe('buildFeatures (manifest contract twin)', () => {
  it('builds features in declared order with scaling', () => {
    const features = buildFeatures(demoManifest, {
      size: 20,
      color: 'Blue',
      optional_age: 30,
    });
    expect(Array.from(features)).toEqual([2, 1, 30]);
  });

  it('applies missing_or_zero fill before scaling', () => {
    const features = buildFeatures(demoManifest, { size: 0, color: 'red', optional_age: null });
    // (50 - 10) / 5 = 8
    expect(features[0]).toBe(8);
    expect(features[2]).toBe(30);
  });

  it('fails when a required input is missing', () => {
    expect(() => buildFeatures(demoManifest, { size: 1, optional_age: 1 })).toThrow(ContractError);
  });
});

describe('interpretOutputs', () => {
  const tensors: RawTensorLike[] = [
    { shape: [1, 1], data: [1] }, // a label output first — must be skipped
    { shape: [1, 2], data: [0.62, 0.38] },
  ];

  it('locates the probability tensor regardless of output order', () => {
    const prediction = interpretOutputs(demoManifest, tensors, 0);
    expect(prediction.predicted_class).toBe(0);
    expect(prediction.predicted_label).toBe('No');
    expect(prediction.positive_probability).toBeCloseTo(0.38, 6);
    expect(prediction.confidence).toBeCloseTo(0.62, 6);
  });

  it('interprets single-column sigmoid models', () => {
    const prediction = interpretOutputs(demoManifest, [{ shape: [1, 1], data: [0.82] }], 0);
    expect(prediction.probabilities?.[1]).toBeCloseTo(0.82, 6);
    expect(prediction.predicted_class).toBe(1);
  });

  it('rejects garbage tensors', () => {
    expect(() => interpretOutputs(demoManifest, [{ shape: [1, 2], data: [7, -13] }], 0)).toThrow(
      ContractError,
    );
  });
});

describe('summarizeBinary + rocCurve (evaluation math twin)', () => {
  it('computes perfect-classifier metrics', () => {
    const summary = summarizeBinary([
      { inputs: {}, positive_probability: 0.9, prediction: 1, target: 1 },
      { inputs: {}, positive_probability: 0.8, prediction: 1, target: 1 },
      { inputs: {}, positive_probability: 0.2, prediction: 0, target: 0 },
      { inputs: {}, positive_probability: 0.1, prediction: 0, target: 0 },
    ]);
    expect(summary.accuracy).toBe(1);
    expect(summary.roc_auc).toBe(1);
    expect(summary.confusion_matrix).toEqual([[2, 0], [0, 2]]);
  });

  it('counts a half-correct run honestly', () => {
    const summary = summarizeBinary([
      { inputs: {}, positive_probability: 0.9, prediction: 1, target: 1 },
      { inputs: {}, positive_probability: 0.8, prediction: 1, target: 0 },
      { inputs: {}, positive_probability: 0.2, prediction: 0, target: 1 },
      { inputs: {}, positive_probability: 0.1, prediction: 0, target: 0 },
    ]);
    expect(summary.accuracy).toBe(0.5);
    // AUC = P(positive ranked above negative): 3 of the 4 pairs rank
    // the positive higher (0.9>0.8, 0.9>0.1, 0.2>0.1), so AUC = 0.75.
    expect(summary.roc_auc).toBeCloseTo(0.75, 9);
    expect(summary.confusion_matrix).toEqual([[1, 1], [1, 1]]);
  });

  it('ignores unlabeled rows for metric math but keeps the count', () => {
    const summary = summarizeBinary([
      { inputs: {}, positive_probability: 0.9, prediction: 1, target: null },
      { inputs: {}, positive_probability: 0.4, prediction: 0, target: 0 },
    ]);
    expect(summary.rows).toBe(2);
    expect(summary.labeled_rows).toBe(1);
    expect(summary.accuracy).toBe(1);
  });

  it('produces a monotonic ROC curve', () => {
    const { points, auc } = rocCurve([
      { p: 0.95, positive: true },
      { p: 0.9, positive: false },
      { p: 0.8, positive: true },
      { p: 0.4, positive: false },
      { p: 0.3, positive: true },
      { p: 0.1, positive: false },
    ]);
    for (let i = 1; i < points.length; i += 1) {
      expect(points[i][0]).toBeGreaterThanOrEqual(points[i - 1][0] - 1e-12);
    }
    expect(auc).toBeGreaterThan(0.5);
    expect(auc).toBeLessThanOrEqual(1);
  });
});

describe('validateManifestContract (import validation)', () => {
  it('accepts the demo manifest', () => {
    expect(() => validateManifestContract(demoManifest)).not.toThrow();
  });

  it('rejects a newer schema version', () => {
    expect(() => validateManifestContract({ ...demoManifest, schema_version: 2 })).toThrow(
      ContractError,
    );
  });

  it('rejects invalid ids, versions and missing hashes', () => {
    expect(() => validateManifestContract({ ...demoManifest, id: 'Not A Slug' })).toThrow();
    expect(() => validateManifestContract({ ...demoManifest, version: 'one' })).toThrow();
    expect(() =>
      validateManifestContract({
        ...demoManifest,
        artifact: { path: 'model.onnx', sha256: null },
      }),
    ).toThrow();
  });
});

describe('parseCsv', () => {
  it('parses headers, rows and quoted cells', () => {
    const parsed = parseCsv('a,b,c\n1,"x,y",3\n2,z,4');
    expect(parsed.columns).toEqual(['a', 'b', 'c']);
    expect(parsed.rows[0].b).toBe('x,y');
    expect(parsed.rows[1].a).toBe('2');
  });

  it('parses the real bundled dataset header', () => {
    const text = readFileSync(
      path.resolve(__dirname, '../../public/data/titanic.csv'),
      'utf-8',
    );
    const parsed = parseCsv(text);
    expect(parsed.columns[0]).toBe('survived');
    expect(parsed.rows.length).toBeGreaterThan(800);
    expect(parseNumberCell(parsed.rows[0].age)).not.toBeNull();
  });
});

describe('computePca', () => {
  it('projects separable 3D data and orders components by variance', () => {
    // Cloud stretched along x, then y, then z — PC1 must be ~x.
    const matrix: number[][] = [];
    for (let i = 0; i < 60; i += 1) {
      matrix.push([
        (i - 30) * 1.0 + (i % 3) * 0.01,
        (i % 7) * 0.35 + (i % 2) * 0.02,
        (i % 3) * 0.05,
      ]);
    }
    const pca = computePca(matrix, 3);
    expect(pca.explainedVariance[0]).toBeGreaterThan(pca.explainedVariance[1]);
    expect(pca.explainedVariance[1]).toBeGreaterThan(pca.explainedVariance[2]);
    expect(pca.projections.length).toBe(60);
    // PC1 loadings dominate on the x axis.
    expect(Math.abs(pca.loadings[0][0])).toBeGreaterThan(Math.abs(pca.loadings[0][1]));
    expect(Math.abs(pca.loadings[0][0])).toBeGreaterThan(Math.abs(pca.loadings[0][2]));
  });

  it('is deterministic across runs', () => {
    const matrix = Array.from({ length: 20 }, (_, i) => [i * 0.3, (i % 5) * 0.8, i * 0.11]);
    const first = computePca(matrix, 3);
    const second = computePca(matrix, 3);
    expect(first.projections).toEqual(second.projections);
  });
});
