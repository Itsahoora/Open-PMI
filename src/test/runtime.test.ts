/**
 * Regression tests for the browser ONNX session hosting.
 *
 * Root cause under test: onnxruntime-web 1.31's WebGPU (JSEP) build is
 * compiled WITHOUT the `ai.onnx.ml` operator set, so every bundled
 * TreeEnsembleClassifier model failed with
 * “ERROR_CODE: 6, No Op registered for TreeEnsembleClassifier with
 *  domain_version of 1” on WebGPU-capable browsers. The provider must
 * now probe WebGPU per model and transparently host such models on the
 * full-opset WASM build, recording the reason for diagnostics.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserRuntimeProvider } from '../runtime/browser';
import type { Manifest } from '../types';

const h = vi.hoisted(() => ({
  webgpuSucceeds: false,
  webgpuCreateCalls: [] as unknown[][],
  wasmCreateCalls: [] as unknown[][],
  lastFeed: null as Record<string, { build?: string }> | null,
  manifest: null as unknown as Manifest,
}));

function makeMockOrt(build: 'wasm' | 'webgpu') {
  class Tensor {
    readonly build = build;
    constructor(
      public type: string,
      public data: Float32Array,
      public dims: number[],
    ) {}
  }
  const createSession = async (...args: unknown[]) => {
    (build === 'webgpu' ? h.webgpuCreateCalls : h.wasmCreateCalls).push(args);
    if (build === 'webgpu' && !h.webgpuSucceeds) {
      throw new Error(
        "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: No Op registered for " +
          'TreeEnsembleClassifier with domain_version of 1',
      );
    }
    return {
      inputNames: ['float_input'],
      outputNames: ['label', 'probabilities'],
      run: async (feeds: Record<string, Tensor>) => {
        h.lastFeed = feeds;
        return {
          label: { type: 'int64', dims: [1], data: [1] },
          probabilities: { type: 'float32', dims: [1, 2], data: Float32Array.from([0.25, 0.75]) },
        };
      },
    };
  };
  return {
    env: { wasm: {}, versions: { web: `1.31.1-test-${build}` } },
    Tensor,
    InferenceSession: { create: createSession },
  };
}

vi.mock('onnxruntime-web/wasm', () => makeMockOrt('wasm'));
vi.mock('onnxruntime-web/webgpu', () => makeMockOrt('webgpu'));

/** Minimal in-memory IndexedDB (jsdom has none). */
function installFakeIndexedDB(): void {
  const stores = new Map<string, Map<string, { id: string }>>([['models', new Map()]]);
  const makeTransaction = (name: string) => {
    const tx: Record<string, unknown> & { oncomplete: (() => void) | null } = { oncomplete: null };
    tx.objectStore = () => ({
      get: (key: string) => {
        const request: { result?: unknown; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          request.result = stores.get(name)?.get(key);
          request.onsuccess?.();
        });
        return request;
      },
      getAll: () => {
        const request: { result?: unknown; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          request.result = [...(stores.get(name)?.values() ?? [])];
          request.onsuccess?.();
        });
        return request;
      },
      put: (value: { id: string }) => {
        const request: { onsuccess?: () => void } = {};
        queueMicrotask(() => {
          stores.get(name)!.set(value.id, value);
          request.onsuccess?.();
          tx.oncomplete?.();
        });
        return request;
      },
      delete: (key: string) => {
        const request: { onsuccess?: () => void } = {};
        queueMicrotask(() => {
          stores.get(name)!.delete(key);
          request.onsuccess?.();
          tx.oncomplete?.();
        });
        return request;
      },
    });
    return tx;
  };
  vi.stubGlobal('indexedDB', {
    open: () => {
      const request: {
        result?: unknown;
        onupgradeneeded?: (() => void) | null;
        onsuccess?: (() => void) | null;
        onerror?: (() => void) | null;
      } = {};
      queueMicrotask(() => {
        request.result = {
          objectStoreNames: { contains: (name: string) => stores.has(name) },
          transaction: makeTransaction,
        };
        request.onsuccess?.();
      });
      return request;
    },
  });
}

function installWebgpuAdapter(): void {
  Object.defineProperty(navigator, 'gpu', {
    configurable: true,
    value: { requestAdapter: async () => ({}) },
  });
}

const artifactBytes = new Uint8Array([0x08, 0x01, 0x12, 0x04, 0x74, 0x65, 0x73, 0x74]);
const artifactHash = createHash('sha256').update(artifactBytes).digest('hex');

function demoManifest(sha256: string): Manifest {
  return {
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
      { name: 'size', label: 'Size', kind: 'float', required: true, min: 0, max: 100, options: [], default: 10 },
    ],
    features: [{ name: 'size', source: 'size', fill: null, encoding: 'identity', scale: null }],
    outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
    metrics: null,
    training: null,
    artifact: { path: 'model.onnx', sha256, size_bytes: artifactBytes.byteLength },
    class_labels: {},
    limitations: null,
    disclaimer: null,
    training_date: null,
  };
}

function installFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.endsWith('models/demo/manifest.json')) {
        return { ok: true, json: async () => h.manifest };
      }
      if (url.endsWith('models/demo/model.onnx')) {
        return { ok: true, arrayBuffer: async () => artifactBytes.buffer };
      }
      return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    }),
  );
}

describe('BrowserRuntimeProvider ONNX session hosting (TreeEnsembleClassifier regression)', () => {
  let provider: BrowserRuntimeProvider;

  beforeEach(() => {
    installFakeIndexedDB();
    installFetch();
    h.manifest = demoManifest(artifactHash);
    h.webgpuCreateCalls.length = 0;
    h.wasmCreateCalls.length = 0;
    h.lastFeed = null;
    h.webgpuSucceeds = false;
    provider = new BrowserRuntimeProvider();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { gpu?: unknown }).gpu;
  });

  it('falls back to the full-opset WASM build when the WebGPU build cannot host an ai.onnx.ml model', async () => {
    installWebgpuAdapter();
    const entry = await provider.loadModel('demo');
    expect(entry.status).toBe('loaded');
    expect(h.webgpuCreateCalls).toHaveLength(1); // WebGPU probed first…
    expect(h.wasmCreateCalls).toHaveLength(1); // …then transparent fallback
    const resident = (
      provider as unknown as { sessions: Map<string, { backend?: string }> }
    ).sessions.get('demo');
    expect(resident?.backend).toBe('wasm');
  });

  it('runs real inference on the fallback session with tensors from the same build', async () => {
    installWebgpuAdapter();
    const result = await provider.runInference('demo', { size: 42 });
    expect(result.model_id).toBe('demo');
    expect(result.prediction.predicted_class).toBe(1);
    expect(result.prediction.positive_probability).toBeCloseTo(0.75);
    expect(h.lastFeed?.float_input?.build).toBe('wasm');
  });

  it('keeps WebGPU hosting for models the JSEP build can run', async () => {
    installWebgpuAdapter();
    h.webgpuSucceeds = true;
    await provider.loadModel('demo');
    const resident = (
      provider as unknown as { sessions: Map<string, { backend?: string }> }
    ).sessions.get('demo');
    expect(resident?.backend).toBe('webgpu');
    await provider.runInference('demo', { size: 7 });
    expect(h.lastFeed?.float_input?.build).toBe('webgpu');
  });

  it('loads on WASM directly when no WebGPU adapter answers', async () => {
    await provider.loadModel('demo');
    expect(h.webgpuCreateCalls).toHaveLength(0);
    expect(h.wasmCreateCalls).toHaveLength(1);
    const result = await provider.runInference('demo', { size: 42 });
    expect(result.prediction.predicted_class).toBe(1);
  });

  it('rejects an artifact whose sha256 does not match the manifest pin', async () => {
    installWebgpuAdapter();
    h.manifest = demoManifest('deadbeef');
    await expect(provider.loadModel('demo')).rejects.toThrow(/integrity check failed/u);
    expect(h.wasmCreateCalls).toHaveLength(0);
    expect(h.webgpuCreateCalls).toHaveLength(0);
  });

  it('reports the WebGPU rejection through diagnostics rather than hiding it', async () => {
    installWebgpuAdapter();
    await provider.loadModel('demo');
    const diagnostics = await provider.diagnostics();
    expect(diagnostics?.onnx_runtime.status).toContain('WASM');
  });
});
