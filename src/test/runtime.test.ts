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
import { publicAsset } from '../runtime/public-asset';
import type { Manifest } from '../types';

const h = vi.hoisted(() => ({
  webgpuSucceeds: false,
  wasmSucceeds: true,
  webgpuError:
    "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: No Op registered for " +
    'TreeEnsembleClassifier with domain_version of 1',
  webgpuCreateCalls: [] as unknown[][],
  wasmCreateCalls: [] as unknown[][],
  webgpuRunError: null as string | null,
  lastFeed: null as Record<string, { build?: string }> | null,
  manifest: null as unknown as Manifest,
  manifests: {} as Record<string, Manifest>,
  wasmModule: null as unknown as { env: { wasm: { wasmPaths?: string } } } | null,
  webgpuModule: null as unknown as { env: { wasm: { wasmPaths?: string } } } | null,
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
      throw new Error(h.webgpuError);
    }
    if (build === 'wasm' && !h.wasmSucceeds) {
      throw new Error(
        "Can't create a session. simulated failure: the WASM build could not host this model either",
      );
    }
    return {
      inputNames: ['float_input'],
      outputNames: ['label', 'probabilities'],
      run: async (feeds: Record<string, Tensor>) => {
        if (build === 'webgpu' && h.webgpuRunError) {
          throw new Error(h.webgpuRunError);
        }
        h.lastFeed = feeds;
        return {
          label: { type: 'int64', dims: [1], data: [1] },
          probabilities: { type: 'float32', dims: [1, 2], data: Float32Array.from([0.25, 0.75]) },
        };
      },
    };
  };
  const module = {
    env: { wasm: {}, versions: { web: `1.31.1-test-${build}` } },
    Tensor,
    InferenceSession: { create: createSession },
  };
  if (build === 'wasm') h.wasmModule = module;
  else h.webgpuModule = module;
  return module;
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

/** WebGPU adapter that counts requestAdapter() calls — the probe
 * caching regression needs to observe every adapter request. */
let adapterRequests = 0;
function installCountingWebgpuAdapter(): void {
  adapterRequests = 0;
  Object.defineProperty(navigator, 'gpu', {
    configurable: true,
    value: {
      requestAdapter: async () => {
        adapterRequests += 1;
        return {};
      },
    },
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
      const notFound = () => ({
        ok: false,
        status: 404,
        headers: { get: (): string | null => null },
        json: async () => ({}),
        arrayBuffer: async () => new ArrayBuffer(0),
      });
      const match = url.match(/models\/([^/]+)\/(manifest\.json|model\.onnx)$/u);
      if (match) {
        const [, id, file] = match;
        const manifest = id === 'demo' ? h.manifest : h.manifests[id];
        if (file === 'manifest.json') {
          if (!manifest) return notFound();
          return { ok: true, headers: { get: (): string | null => null }, json: async () => manifest };
        }
        return { ok: true, headers: { get: (): string | null => String(artifactBytes.byteLength) }, arrayBuffer: async () => artifactBytes.buffer };
      }
      return notFound();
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
    h.webgpuRunError = null;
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

  it('probes the WebGPU adapter exactly once per provider lifetime (capabilities + model loads)', async () => {
    installCountingWebgpuAdapter();
    h.webgpuSucceeds = true;
    // Capability refreshes and per-model session creation all share one
    // requestAdapter() probe; re-probing per call was the source of
    // repeated WebGPU provider-creation console noise.
    await provider.capabilities();
    await provider.capabilities();
    await provider.loadModel('demo');
    await provider.loadModel('demo');
    await provider.capabilities();
    expect(adapterRequests).toBe(1);
  });

  it('memoizes the capability report without re-probing or importing ORT', async () => {
    installCountingWebgpuAdapter();
    const first = await provider.capabilities();
    const second = await provider.capabilities();
    expect(second).toBe(first);
    expect(adapterRequests).toBe(1);
    expect(first.inferenceNotes.join(' ')).toContain('onnxruntime-web');
    expect(first.inferenceNotes.join(' ')).toContain('loads on first model session');
  });

  it('never re-attempts the doomed WebGPU hosting for a model the JSEP build rejected', async () => {
    installWebgpuAdapter();
    h.webgpuSucceeds = false; // JSEP build cannot host this model
    await provider.loadModel('demo');
    expect(h.webgpuCreateCalls).toHaveLength(1);
    // LRU eviction + reload: the remembered rejection must route
    // straight to WASM instead of re-failing (and re-logging) on WebGPU.
    const internal = provider as unknown as {
      sessions: Map<string, unknown>;
    };
    internal.sessions.delete('demo');
    await provider.loadModel('demo');
    expect(h.webgpuCreateCalls).toHaveLength(1);
    expect(internal.sessions.get('demo')).toMatchObject({ backend: 'wasm' });
  });

  it('re-hosts a model on WASM and retries once when the WebGPU device is lost mid-inference', async () => {
    installWebgpuAdapter();
    h.webgpuSucceeds = true;
    await provider.loadModel('demo');
    h.webgpuRunError = 'GPUDevice has been lost (GPU device lost)';
    const result = await provider.runInference('demo', { size: 42 });
    expect(result.prediction.predicted_class).toBe(1);
    // The retried batch runs on the WASM build's tensors.
    expect(h.lastFeed?.float_input?.build).toBe('wasm');
    const internal = provider as unknown as {
      sessions: Map<string, unknown>;
    };
    expect(internal.sessions.get('demo')).toMatchObject({ backend: 'wasm' });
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

describe('BrowserRuntimeProvider regression coverage', () => {
  let provider: BrowserRuntimeProvider;

  const registerModel = (id: string, sha256Pin: string = artifactHash): void => {
    const manifest = demoManifest(sha256Pin);
    manifest.id = id;
    h.manifests[id] = manifest;
  };

  beforeEach(() => {
    installFakeIndexedDB();
    installFetch();
    h.manifest = demoManifest(artifactHash);
    h.manifests = {};
    h.webgpuCreateCalls.length = 0;
    h.wasmCreateCalls.length = 0;
    h.lastFeed = null;
    h.webgpuSucceeds = false;
    h.wasmSucceeds = true;
    h.webgpuError =
      "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: No Op registered for " +
      'TreeEnsembleClassifier with domain_version of 1';
    provider = new BrowserRuntimeProvider();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (navigator as { gpu?: unknown }).gpu;
  });

  it('propagates the WASM failure and keeps the WebGPU rejection in diagnostics when both builds reject a model', async () => {
    installWebgpuAdapter();
    h.wasmSucceeds = false;
    await expect(provider.loadModel('demo')).rejects.toThrow(
      /WASM build could not host this model either/u,
    );
    expect(h.webgpuCreateCalls).toHaveLength(1);
    expect(h.wasmCreateCalls).toHaveLength(1);
    const diagnostics = await provider.diagnostics();
    const onnx = (diagnostics?.onnx_runtime ?? {}) as { webgpu_rejection?: string | null };
    expect(onnx.webgpu_rejection).toContain('TreeEnsembleClassifier');
    expect((provider as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
  });

  it('falls back regardless of which ai.onnx.ml domain version the JSEP build rejects', async () => {
    installWebgpuAdapter();
    h.webgpuError =
      "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: No Op registered for " +
      'TreeEnsembleClassifier with domain_version of 2';
    const entry = await provider.loadModel('demo');
    expect(entry.status).toBe('loaded');
    expect(h.wasmCreateCalls).toHaveLength(1);
  });

  it('distinguishes a successful fallback from successful WebGPU execution in diagnostics', async () => {
    installWebgpuAdapter();
    const capabilities = await provider.capabilities();
    expect(capabilities.inference).toBe(true);

    await provider.loadModel('demo'); // falls back to WASM
    let onnx = (await provider.diagnostics())?.onnx_runtime as {
      webgpu?: boolean;
      status?: string;
      webgpu_rejection?: string | null;
    };
    expect(onnx.webgpu).toBe(true);
    expect(onnx.status).toContain('WASM');
    expect(onnx.webgpu_rejection).toContain('TreeEnsembleClassifier');

    // A model the JSEP build CAN host keeps WebGPU and clears the rejection.
    h.webgpuSucceeds = true;
    registerModel('demo-webgpu');
    await provider.loadModel('demo-webgpu');
    onnx = (await provider.diagnostics())?.onnx_runtime as typeof onnx;
    expect(onnx.webgpu_rejection).toBeNull();
    expect(onnx.status).toContain('WebGPU-capable device');
    expect(onnx.status).not.toContain('WASM build');
    await provider.runInference('demo-webgpu', { size: 3 });
    expect(h.lastFeed?.float_input?.build).toBe('webgpu');
  });

  it('configures both ORT builds to load their wasm binaries from the served ort/ directory', async () => {
    installWebgpuAdapter();
    await provider.loadModel('demo');
    expect(h.wasmModule).not.toBeNull();
    expect(h.webgpuModule).not.toBeNull();
    expect(h.wasmModule?.env.wasm.wasmPaths).toBe(publicAsset('ort/'));
    expect(h.webgpuModule?.env.wasm.wasmPaths).toBe(publicAsset('ort/'));
  });

  it('rejects an import whose manifest hash pin does not match the artifact', async () => {
    const manifest = demoManifest('deadbeef');
    manifest.id = 'imported-bad';
    const payload = {
      manifest: new TextEncoder().encode(JSON.stringify(manifest)),
      artifact: artifactBytes.slice(),
    };
    const preview = await provider.importPreview(payload);
    expect(preview.ok).toBe(false);
    expect(preview.error ?? '').toMatch(/integrity check failed/u);
    await expect(provider.importModel(payload)).rejects.toThrow(/integrity check failed/u);
    expect(h.wasmCreateCalls).toHaveLength(0);
  });

  it('installs a verified import into IndexedDB and runs it through a real session', async () => {
    const manifest = demoManifest(artifactHash);
    manifest.id = 'imported-demo';
    const payload = {
      manifest: new TextEncoder().encode(JSON.stringify(manifest)),
      artifact: artifactBytes.slice(),
    };
    const preview = await provider.importPreview(payload);
    expect(preview.ok).toBe(true);
    const report = await provider.importModel(payload);
    expect(report.model_id).toBe('imported-demo');
    expect(report.artifact_sha256).toBe(artifactHash);
    const entry = await provider.loadModel('imported-demo');
    expect(entry.status).toBe('loaded');
    const result = await provider.runInference('imported-demo', { size: 5 });
    expect(result.prediction.predicted_class).toBe(1);
    expect(result.prediction.positive_probability).toBeCloseTo(0.75);
  });

  it('deduplicates concurrent loads of the same model into a single session creation', async () => {
    const [a, b] = await Promise.all([provider.loadModel('demo'), provider.loadModel('demo')]);
    expect(a.status).toBe('loaded');
    expect(b.status).toBe('loaded');
    expect(h.wasmCreateCalls).toHaveLength(1);
    expect(h.webgpuCreateCalls).toHaveLength(0);
    expect((provider as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(1);
  });

  it('evicts least-recently-used sessions beyond the cap and re-creates them on demand', async () => {
    for (const id of ['m1', 'm2', 'm3', 'm4', 'm5']) {
      registerModel(id);
      expect((await provider.loadModel(id)).status).toBe('loaded');
    }
    const sessionIds = () =>
      [...(provider as unknown as { sessions: Map<string, unknown> }).sessions.keys()].sort();
    expect(sessionIds()).toEqual(['m2', 'm3', 'm4', 'm5']); // m1 evicted (cap 4)
    expect(h.wasmCreateCalls).toHaveLength(5);

    await provider.loadModel('m1'); // re-created on demand, m2 evicted
    expect(sessionIds()).toEqual(['m1', 'm3', 'm4', 'm5']);
    expect(h.wasmCreateCalls).toHaveLength(6);

    await provider.loadModel('m5'); // resident: LRU refresh only
    expect(h.wasmCreateCalls).toHaveLength(6);

    const result = await provider.runInference('m3', { size: 2 });
    expect(result.prediction.predicted_class).toBe(1);
    expect(h.lastFeed?.float_input?.build).toBe('wasm');
  });

  it('surfaces an ONNX runtime initialization failure at model load while capabilities stay lazy', async () => {
    vi.resetModules();
    vi.doMock('onnxruntime-web/wasm', () => ({
      // The module loads, but initializing it (env access happens before the
      // first session) fails the way a broken or missing WASM bundle does.
      get env() {
        throw new Error('onnxruntime-web/wasm could not be initialized');
      },
      Tensor: class {},
      InferenceSession: {
        create: async () => {
          throw new Error('onnxruntime-web/wasm could not be initialized');
        },
      },
    }));
    const { BrowserRuntimeProvider: FreshProvider } = await import('../runtime/browser');
    const fresh = new FreshProvider();
    // The ORT module now loads lazily (on first model session): a broken
    // runtime surfaces at loadModel — the honest error path — while
    // capabilities() no longer eagerly imports the multi-megabyte bundle.
    await expect(fresh.loadModel('demo')).rejects.toThrow(/could not be initialized/u);
    const capabilities = await fresh.capabilities();
    expect(capabilities.inference).toBe(true);
    expect(capabilities.inferenceNotes.join(' ')).toContain('loads on first model session');
  });
});

describe('Polar LR prediction honors TitleCase feature names (diabetes regression)', () => {
  it('maps slugged manifest inputs to the artifact\'s raw column names', async () => {
    // The in-browser trainer names weights after the raw CSV columns
    // ("Pregnancies"), while the generated manifest slugs the inputs
    // ("pregnancies"). Before the fix, the lookup missed and every
    // feature silently became 0 — the model answered with a constant
    // sigmoid(bias) for any input.
    const { BrowserRuntimeProvider: Provider } = await import('../runtime/browser');
    const provider = new Provider();

    // Train-side artifact: featureNames carry the raw column spelling.
    const weightsJson = JSON.stringify({
      featureNames: ['Pregnancies', 'Glucose', 'BMI'],
      weights: [0.8, 1.2, -0.5],
      bias: -0.1,
      scaler: { mean: [3.8, 120.0, 32.0], std: [3.4, 31.0, 7.2] },
    });
    const bytes = new TextEncoder().encode(weightsJson);

    // Manifest built exactly the way registerTrainedModel builds it:
    // inputs get the slug, the label keeps the raw column name.
    const manifest: Manifest = {
      schema_version: 1,
      id: 'lr-diabetes',
      name: 'Logistic regression — diabetes',
      description: '',
      version: '1.0.0',
      author: null,
      framework: null,
      format: 'polar-lr-json',
      task: 'binary_classification',
      tags: [],
      dataset: null,
      inputs: ['Pregnancies', 'Glucose', 'BMI'].map((name) => ({
        name: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        label: name,
        kind: 'float' as const,
        required: true,
        min: null,
        max: null,
        options: [],
        default: null,
      })),
      features: ['Pregnancies', 'Glucose', 'BMI'].map((name) => ({
        name,
        source: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
        fill: null,
        encoding: 'identity' as const,
        scale: null,
      })),
      outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
      metrics: null,
      training: null,
      artifact: { path: 'model.json', sha256: null, size_bytes: bytes.byteLength },
      class_labels: { positive: 'Diabetes', negative: 'No diabetes' },
      limitations: null,
      disclaimer: null,
      training_date: null,
    };

    // Drive the prediction path through the private predictRows via
    // runInference with a stubbed stored model.
    const storage = await (provider as unknown as {
      idbGetAll: () => Promise<unknown[]>;
    });
    void storage;
    // The provider loads from IndexedDB; inject the model directly by
    // calling the internal loader with a patched storedOrBuiltin.
    const internal = provider as unknown as {
      storedOrBuiltin: (id: string) => Promise<unknown>;
    };
    const stored = {
      id: 'lr-diabetes',
      manifest,
      artifact: bytes.buffer,
      origin: 'trained-in-browser',
    };
    (provider as unknown as Record<string, unknown>).storedOrBuiltin = async () => stored;

    const result = await provider.runInference('lr-diabetes', {
      pregnancies: 6,
      glucose: 150,
      bmi: 35,
    });
    // With the fix the features actually reach the weights: the
    // probability must differ from the constant sigmoid(bias) baseline
    // (sigmoid(-0.1) ≈ 0.475)…
    expect(result.prediction.positive_probability).not.toBeCloseTo(0.47503, 5);
    // …and two different inputs must produce two different scores.
    const other = await provider.runInference('lr-diabetes', {
      pregnancies: 1,
      glucose: 90,
      bmi: 22,
    });
    expect(other.prediction.positive_probability).not.toEqual(
      result.prediction.positive_probability,
    );
  });
});
