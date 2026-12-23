/**
 * Browser runtime provider.
 *
 * A genuine browser execution kernel, not a desktop mock:
 *
 * * ONNX models run through ONNX Runtime Web (WebGPU when the model's
 *   operators are available there, the full-opset WASM build otherwise) —
 *   sessions are lazily created and LRU-cached;
 * * the model registry combines built-in models shipped in `/models`
 *   with imported and in-browser-trained models stored in IndexedDB;
 * * training runs inside a dedicated Web Worker (logistic regression
 *   with real gradient descent and honest hold-out metrics);
 * * experiments persist in localStorage with the same record shape the
 *   desktop writes;
 * * capabilities are detected and reported — never assumed.
 */

import type {
  DiagnosticsReport,
  EvaluationRow,
  EvaluationRun,
  ExperimentRecord,
  ImportPreview,
  ImportReport,
  InferenceResult,
  Manifest,
  Prediction,
  RegistryEntry,
  RuntimeCapabilities,
  TrainingJob,
} from '../types';
import {
  buildFeatures,
  coerceInput,
  ContractError,
  interpretOutputs,
  parseCsv,
  parseNumberCell,
  summarizeBinary,
  type RawTensorLike,
} from './models';
import { RuntimeError, type ImportPayload, type RuntimeProvider, type TrainingEvent, type UpdateChannel, type UpdateCheckResult } from './types';
import { publicAsset } from './public-asset';
import { versionInfo } from '../pwa/version';

const BUILTIN_MODELS = ['titanic', 'diabetes', 'iris-setosa', 'wine-class'] as const;
const MAX_RESIDENT_SESSIONS = 4;
const EXPERIMENTS_KEY = 'open-pmi-polar-experiments';

/** Version of the bundled `onnxruntime-web` dependency. Kept in sync by
 * `src/test/ort-version.test.ts` (fails CI on drift). Read statically so
 * capability reporting never has to import the multi-megabyte runtime —
 * the ORT module now loads when the first model session is created. */
const ORT_WEB_VERSION = '1.31.1';

/* ------------------------------------------------------------------ */
/* IndexedDB model store                                              */
/* ------------------------------------------------------------------ */

interface StoredModel {
  id: string;
  manifest: Manifest;
  /** ONNX bytes or Polar LR JSON text. */
  artifact: ArrayBuffer;
  origin: 'builtin' | 'imported' | 'trained-in-browser';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('open-pmi-polar', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('models')) {
        db.createObjectStore('models', { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function idbPut(store: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    transaction.objectStore(store).put(value);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function idbDelete(store: string, key: string): Promise<void> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readwrite');
    transaction.objectStore(store).delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function idbAll<T>(store: string): Promise<T[]> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readonly');
    const request = transaction.objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result as T[]);
    request.onerror = () => reject(request.error);
  });
}

async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, 'readonly');
    const request = transaction.objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result as T | undefined);
    request.onerror = () => reject(request.error);
  });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

async function sha256(bytes: Uint8Array): Promise<string> {
  // Hash the typed-array view itself, never a bare ArrayBuffer: the
  // WebCrypto spec accepts any BufferSource, but some runtimes reject
  // ArrayBuffers created outside their own realm (Node 20's webcrypto
  // inside the vitest jsdom sandbox is the known case) while typed-array
  // views pass the realm-independent ArrayBuffer.isView brand check on
  // every supported Node version and browser. The cast is sound because
  // artifacts are always backed by plain ArrayBuffers here.
  const digest = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function nowIso(): string {
  return new Date().toISOString();
}

function toBytes(array: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(array.byteLength);
  new Uint8Array(copy).set(array);
  return copy;
}

/* ------------------------------------------------------------------ */
/* Provider                                                           */
/* ------------------------------------------------------------------ */

type OrtModule = typeof import('onnxruntime-web');

interface ResidentSession {
  kind: 'onnx' | 'polar-lr';
  session?: unknown;
  /** ORT build that created the session; tensors must come from it. */
  ort?: OrtModule;
  backend?: 'webgpu' | 'wasm';
  artifact?: ArrayBuffer;
  lru: number;
}

export class BrowserRuntimeProvider implements RuntimeProvider {
  readonly id = 'browser' as const;

  private ortWasmModule: Promise<OrtModule> | null = null;
  private ortWebgpuModule: Promise<OrtModule> | null = null;
  /** In-flight loadModel calls, keyed by model id (concurrency dedupe). */
  private loading = new Map<string, Promise<RegistryEntry>>();
  /** Last reason a session could not be hosted on the WebGPU build (diagnostics). */
  private webgpuRejection: string | null = null;
  /** Models the WebGPU (JSEP) build demonstrably cannot host — never re-probed. */
  private jsepRejected = new Set<string>();
  /** Single in-flight `requestAdapter()` probe for the provider lifetime. */
  private webgpuProbe: Promise<boolean> | null = null;
  /** Memoized capability report — one probe, no repeated ORT probing. */
  private capabilitiesCache: Promise<RuntimeCapabilities> | null = null;
  /** Resolved model artifacts/manifests, so inference never refetches them. */
  private storedCache = new Map<string, Promise<StoredModel>>();
  private sessions = new Map<string, ResidentSession>();
  private lruCounter = 0;
  private listeners = new Set<(event: TrainingEvent) => void>();
  private jobs = new Map<string, TrainingJob>();
  private jobOrder: string[] = [];
  private worker: Worker | null = null;
  private webgpu: boolean | null = null;

  /* ---------------- capabilities ---------------- */

  async capabilities(): Promise<RuntimeCapabilities> {
    // Capabilities are immutable for a provider instance (the underlying
    // browser API set cannot appear mid-session); the report is computed
    // once and reused. The WebGPU probe inside is likewise cached.
    if (!this.capabilitiesCache) {
      this.capabilitiesCache = this.computeCapabilities().catch((error: unknown) => {
        this.capabilitiesCache = null;
        throw error;
      });
    }
    return this.capabilitiesCache;
  }

  private async computeCapabilities(): Promise<RuntimeCapabilities> {
    this.webgpu = await this.probeWebgpu();
    const notes: string[] = [
      // Reported from the pinned dependency version without importing
      // the runtime: the ORT Web bundles (JS + ~15–30 MB of WASM) load
      // when the first model session is created, not at capability time.
      `onnxruntime-web ${ORT_WEB_VERSION} (loads on first model session)`,
    ];
    if (this.webgpu) {
      notes.push('WebGPU adapter available; models run on WebGPU when their operators allow it, otherwise on the WASM build');
    } else {
      notes.push('No WebGPU adapter; inference runs on WASM');
    }

    return {
      runtime: 'browser',
      inference: true,
      inferenceBackend: this.webgpu ? 'ONNX Runtime Web (WebGPU with WASM fallback)' : 'ONNX Runtime Web (WASM)',
      inferenceNotes: notes,
      nativeTraining: false,
      browserTraining: typeof Worker !== 'undefined',
      modelImport: true,
      experiments: true,
      desktopUpdates: false,
      engineCompanion: false,
      pythonDescription: null,
    };
  }

  /** True only when a real WebGPU adapter responds — `navigator.gpu`
   * existing is not sufficient: headless and driverless environments
   * return null from requestAdapter(), and the WebGPU execution
   * provider can stall instead of falling back.
   *
   * The probe is cached: `requestAdapter()` is called exactly once per
   * provider instance (it was previously re-issued per model load and
   * per capability refresh). Invalidated only when a WebGPU session
   * later fails in a way that indicates the adapter or device is gone. */
  private async probeWebgpu(): Promise<boolean> {
    if (!this.webgpuProbe) {
      this.webgpuProbe = this.probeWebgpuOnce().catch(() => false);
    }
    return this.webgpuProbe;
  }

  private async probeWebgpuOnce(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !('gpu' in navigator)) return false;
    const adapter = await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter();
    return adapter != null;
  }

  /** Error text that indicates the adapter/device vanished mid-session. */
  private looksLikeDeviceLoss(error: unknown): boolean {
    const text = error instanceof Error ? `${error.message} ${error.name}` : String(error);
    return /device[\s_-]*(lost|loss)|adapter[\s_-]*(removed|lost)|WebGPU.*(lost|invalid)/i.test(text);
  }

  /* ---------------- registry ---------------- */

  async registry(): Promise<RegistryEntry[]> {
    const entries: RegistryEntry[] = [];

    // Built-in models served from /models/<id>/.
    for (const id of BUILTIN_MODELS) {
      try {
        const manifestResponse = await fetch(publicAsset(`models/${id}/manifest.json`));
        if (!manifestResponse.ok) continue;
        const manifest = (await manifestResponse.json()) as Manifest;
        const artifactResponse = await fetch(publicAsset(`models/${id}/model.onnx`), { method: 'HEAD' });
        if (!artifactResponse.ok) {
          entries.push(this.brokenEntry(manifest, `artifact models/${id}/model.onnx is unavailable`, 'builtin'));
          continue;
        }
        const size = Number(artifactResponse.headers.get('content-length') ?? 0) || null;
        entries.push({
          manifest,
          status: this.sessions.has(id) ? 'loaded' : 'discovered',
          origin: 'builtin',
          artifact_size: size,
          error: null,
          legacy: false,
        });
      } catch (error) {
        entries.push(this.brokenEntry(placeholderManifest(id), String(error), 'builtin'));
      }
    }

    // Imported + in-browser-trained models from IndexedDB.
    const stored = await idbAll<StoredModel>('models');
    for (const model of stored) {
      entries.push({
        manifest: model.manifest,
        status: this.sessions.has(model.id) ? 'loaded' : 'discovered',
        origin: model.origin,
        artifact_size: model.artifact.byteLength,
        error: null,
        legacy: false,
      });
    }
    return entries;
  }

  private brokenEntry(manifest: Manifest, error: string, origin: string): RegistryEntry {
    return {
      manifest,
      status: 'broken',
      origin,
      artifact_size: null,
      error,
      legacy: false,
    };
  }

  private async storedOrBuiltin(id: string): Promise<StoredModel> {
    // Resolved artifacts are cached for the provider's lifetime: without
    // this, every inference call re-fetched the full model artifact and
    // re-parsed it (a 5 MB download per slider tick in Model Studio).
    // Invalidated whenever a model is written (import / in-browser
    // training) so a new artifact is picked up.
    const cached = this.storedCache.get(id);
    if (cached) return cached;
    const load = this.fetchStoredModel(id).catch((error: unknown) => {
      this.storedCache.delete(id);
      throw error;
    });
    this.storedCache.set(id, load);
    return load;
  }

  private async fetchStoredModel(id: string): Promise<StoredModel> {
    const stored = await idbGet<StoredModel>('models', id);
    if (stored) return stored;
    const manifestResponse = await fetch(publicAsset(`models/${id}/manifest.json`));
    if (!manifestResponse.ok) {
      throw new RuntimeError(`model manifest request failed (${manifestResponse.status})`, this.id);
    }
    const manifest = (await manifestResponse.json()) as Manifest;
    const artifactResponse = await fetch(publicAsset(`models/${id}/model.onnx`));
    if (!artifactResponse.ok) {
      throw new RuntimeError(`model artifact request failed (${artifactResponse.status})`, this.id);
    }
    const artifact = await artifactResponse.arrayBuffer();
    return { id, manifest, artifact, origin: 'builtin' };
  }

  /* ---------------- sessions ---------------- */

  /**
   * Load an ORT Web build, cached per flavor with retry-on-failure:
   *
   * - `wasm` — the pure WASM bundle. Its binaries contain the complete
   *   operator set, including `ai.onnx.ml` (TreeEnsembleClassifier and
   *   friends) that every bundled scikit-learn model needs.
   * - `webgpu` — the JSEP bundle for WebGPU-capable browsers. The JSEP
   *   binaries are compiled WITHOUT the `ai.onnx.ml` operator set, so
   *   models needing those operators cannot be hosted by this build at
   *   all (session creation fails with
   *   “No Op registered for TreeEnsembleClassifier with domain_version of 1”).
   *   `createOnnxSession` therefore probes WebGPU first and transparently
   *   retries on the `wasm` build when the model cannot run there.
   */
  private async ortModuleFor(flavor: 'wasm' | 'webgpu'): Promise<OrtModule> {
    const load = async (): Promise<OrtModule> => {
      const module =
        flavor === 'webgpu'
          ? ((await import('onnxruntime-web/webgpu')) as unknown as OrtModule)
          : ((await import('onnxruntime-web/wasm')) as unknown as OrtModule);
      module.env.wasm.wasmPaths = publicAsset('ort/');
      return module;
    };
    if (flavor === 'webgpu') {
      if (!this.ortWebgpuModule) {
        const loading = load();
        this.ortWebgpuModule = loading.catch((error: unknown) => {
          this.ortWebgpuModule = null;
          throw error;
        });
      }
      return this.ortWebgpuModule;
    }
    if (!this.ortWasmModule) {
      const loading = load();
      this.ortWasmModule = loading.catch((error: unknown) => {
        this.ortWasmModule = null;
        throw error;
      });
    }
    return this.ortWasmModule;
  }

  /** The full-opset WASM build — Tensor construction and the fallback host. */
  private async ort(): Promise<OrtModule> {
    return this.ortModuleFor('wasm');
  }

  async loadModel(modelId: string): Promise<RegistryEntry> {
    // Concurrent loads of the same model must share a single session
    // creation pass; racing callers would otherwise create duplicate
    // ONNX sessions (and double-fetch artifacts) for the same model.
    const inFlight = this.loading.get(modelId);
    if (inFlight) return inFlight;
    const load = this.loadModelOnce(modelId).finally(() => this.loading.delete(modelId));
    this.loading.set(modelId, load);
    return load;
  }

  private async loadModelOnce(modelId: string): Promise<RegistryEntry> {
    const stored = await this.storedOrBuiltin(modelId);
    if (!this.sessions.has(modelId)) {
      if (stored.manifest.format === 'onnx') {
        const expectedHash = stored.manifest.artifact?.sha256;
        if (expectedHash) {
          const actualHash = await sha256(new Uint8Array(stored.artifact));
          if (actualHash !== expectedHash) {
            throw new RuntimeError(
              `artifact integrity check failed: manifest expects ${expectedHash}, computed ${actualHash}`,
              this.id,
            );
          }
        }
        this.remember(modelId, await this.createOnnxSession(modelId, stored.artifact));
      } else {
        // Polar LR artifacts are evaluated directly from the weights JSON.
        this.remember(modelId, { kind: 'polar-lr', artifact: stored.artifact });
      }
    } else {
      this.touch(modelId);
    }
    return this.entryAfterLoad(stored);
  }

  /**
   * Create an ONNX session on the best build that can actually host the
   * model. WebGPU is attempted first on capable browsers, but the JSEP
   * build ships without the `ai.onnx.ml` operator set, so every bundled
   * tree model fails there (`ERROR_CODE: 6`, previously surfaced to users
   * as a hard “Loading failed”). On that failure the model transparently
   * loads on the pure WASM build — which has the full operator set — and
   * the reason is recorded for the diagnostics panel, not swallowed.
   *
   * The rejection is remembered per model: a model the JSEP build cannot
   * host is never re-probed on WebGPU (reloading it from the registry or
   * LRU eviction no longer retriggers the doomed attempt and its console
   * error). Only a provider restart (page reload) resets the decision.
   */
  private async createOnnxSession(modelId: string, artifact: ArrayBuffer): Promise<Omit<ResidentSession, 'lru'>> {
    if (!this.jsepRejected.has(modelId) && (await this.probeWebgpu())) {
      try {
        const ort = await this.ortModuleFor('webgpu');
        const session = await ort.InferenceSession.create(artifact, {
          executionProviders: ['webgpu', 'wasm'],
        });
        this.webgpuRejection = null;
        return { kind: 'onnx', session, ort, backend: 'webgpu' };
      } catch (error) {
        this.jsepRejected.add(modelId);
        this.webgpuRejection =
          'the WebGPU (JSEP) build cannot host this model — it is compiled without some ' +
          `operator sets (notably ai.onnx.ml): ${error instanceof Error ? error.message : String(error)}`;
        // If the adapter/device itself is gone (driver reset, GPU lost),
        // the cached probe is stale: clear it so a later page interaction
        // can re-evaluate (and fall back cleanly) instead of trusting a
        // dead adapter.
        if (this.looksLikeDeviceLoss(error)) {
          this.webgpuProbe = null;
          this.webgpuRejection = `WebGPU adapter/device was lost during session creation: ${
            error instanceof Error ? error.message : String(error)
          }`;
        }
      }
    }
    const ort = await this.ortModuleFor('wasm');
    const session = await ort.InferenceSession.create(artifact, { executionProviders: ['wasm'] });
    return { kind: 'onnx', session, ort, backend: 'wasm' };
  }

  private remember(modelId: string, session: Omit<ResidentSession, 'lru'>): void {
    const resident: ResidentSession = { ...session, lru: ++this.lruCounter };
    this.sessions.set(modelId, resident);
    // Evict LRU beyond the cap.
    while (this.sessions.size > MAX_RESIDENT_SESSIONS) {
      let oldest: string | null = null;
      let oldestValue = Infinity;
      for (const [key, value] of this.sessions) {
        if (value.lru < oldestValue) {
          oldest = key;
          oldestValue = value.lru;
        }
      }
      if (oldest) this.sessions.delete(oldest);
      else break;
    }
  }

  private touch(modelId: string): void {
    const session = this.sessions.get(modelId);
    if (session) {
      session.lru = ++this.lruCounter;
    }
  }

  private async entryAfterLoad(stored: StoredModel): Promise<RegistryEntry> {
    return {
      manifest: stored.manifest,
      status: 'loaded',
      origin: stored.origin,
      artifact_size: stored.artifact.byteLength,
      error: null,
      legacy: false,
    };
  }

  async unloadModel(modelId: string): Promise<RegistryEntry> {
    this.sessions.delete(modelId);
    const stored = await idbGet<StoredModel>('models', modelId);
    if (stored) {
      return {
        manifest: stored.manifest,
        status: 'discovered',
        origin: stored.origin,
        artifact_size: stored.artifact.byteLength,
        error: null,
        legacy: false,
      };
    }
    const manifestResponse = await fetch(publicAsset(`models/${modelId}/manifest.json`));
    if (!manifestResponse.ok) {
      // A missing manifest is an honest broken entry — never a JSON
      // parse error leaking out of fetch.
      return this.brokenEntry(
        placeholderManifest(modelId),
        `manifest models/${modelId}/manifest.json is unavailable`,
        'builtin',
      );
    }
    const manifest = (await manifestResponse.json()) as Manifest;
    return {
      manifest,
      status: 'discovered',
      origin: 'builtin',
      artifact_size: null,
      error: null,
      legacy: false,
    };
  }

  /* ---------------- inference ---------------- */

  async runInference(
    modelId: string,
    inputs: Record<string, unknown>,
  ): Promise<InferenceResult> {
    const started = performance.now();
    const stored = await this.storedOrBuiltin(modelId);
    const entry = await this.loadSessionIfAbsent(stored);
    const prediction = await this.predictOne(stored.manifest, entry, inputs);
    return {
      model_id: modelId,
      elapsed_ms: performance.now() - started,
      prediction,
      disclaimer: stored.manifest.disclaimer ?? null,
    };
  }

  private async loadSessionIfAbsent(stored: StoredModel): Promise<ResidentSession> {
    let session = this.sessions.get(stored.id);
    if (!session) {
      await this.loadModel(stored.id);
      session = this.sessions.get(stored.id);
    }
    if (!session) throw new RuntimeError(`model '${stored.id}' could not be loaded`, this.id);
    this.touch(stored.id);
    return session;
  }

  private async predictOne(
    manifest: Manifest,
    session: ResidentSession,
    inputs: Record<string, unknown>,
  ): Promise<Prediction> {
    const rows = await this.predictRows(manifest, session, [inputs]);
    if (rows.length === 0) throw new RuntimeError('no prediction was produced', this.id);
    return rows[0];
  }

  private async predictRows(
    manifest: Manifest,
    session: ResidentSession,
    inputRows: Array<Record<string, unknown>>,
  ): Promise<Prediction[]> {
    if (session.kind === 'polar-lr') {
      const weights = JSON.parse(
        new TextDecoder().decode(session.artifact ?? new ArrayBuffer(0)),
      ) as {
        featureNames: string[];
        weights: number[];
        bias: number;
        scaler: { mean: number[]; std: number[] };
      };
      return inputRows.map((row) => {
        const raw = weights.featureNames.map((name) => {
          // The worker names features after the raw CSV column (e.g.
          // `Pregnancies`), while manifest inputs get the slugged name
          // (`pregnancies`). Bridge the two spellings — case-sensitive
          // lookup matched nothing on TitleCase datasets and every
          // feature silently became 0, making the model predict a
          // constant. The exact `label` match covers imported artifacts,
          // the case-insensitive match covers trainer-generated ones.
          const field =
            manifest.inputs.find((input) => input.name === name) ??
            manifest.inputs.find(
              (input) =>
                input.label === name ||
                input.name.toLowerCase() === name.toLowerCase(),
            );
          if (!field) return Number(row[name]) || 0;
          const value = coerceInput(field, row[field.name]);
          return value === null ? 0 : Number(value);
        });
        const standardized = raw.map(
          (value, index) => (value - weights.scaler.mean[index]) / (weights.scaler.std[index] || 1),
        );
        let z = weights.bias;
        standardized.forEach((value, index) => {
          z += value * weights.weights[index];
        });
        const positive = 1 / (1 + Math.exp(-z));
        return {
          predicted_class: positive >= 0.5 ? 1 : 0,
          predicted_label: positive >= 0.5 ? manifest.class_labels?.positive ?? 'positive' : manifest.class_labels?.negative ?? 'negative',
          probabilities: [1 - positive, positive],
          positive_probability: positive,
          value: null,
          confidence: Math.max(positive, 1 - positive),
        } satisfies Prediction;
      });
    }

    const features = inputRows.map((row) => buildFeatures(manifest, row));
    const width = manifest.features.length;
    const flat = new Float32Array(features.length * width);
    features.forEach((row, i) => flat.set(row, i * width));
    // Tensors must be constructed by the same build that created the session.
    const ort = session.ort ?? (await this.ort());
    const tensor = new ort.Tensor('float32', flat, [features.length, width]);
    const sessionInstance = session.session as import('onnxruntime-web').InferenceSession;
    const inputName = sessionInstance.inputNames?.[0] ?? 'float_input';

    let results: Record<string, unknown>;
    try {
      results = (await sessionInstance.run({ [inputName]: tensor })) as Record<string, unknown>;
    } catch (error) {
      // A live WebGPU session whose device vanished mid-run (driver
      // reset, GPU sleep): transparently re-host THIS model on the WASM
      // build and retry the batch exactly once. The device loss is
      // recorded for diagnostics; a second failure propagates.
      if (session.backend === 'webgpu' && this.looksLikeDeviceLoss(error)) {
        this.jsepRejected.add(manifest.id);
        this.webgpuProbe = null;
        this.webgpuRejection = `WebGPU device was lost during inference; the model was re-hosted on the WASM build (${
          error instanceof Error ? error.message : String(error)
        })`;
        this.sessions.delete(manifest.id);
        await this.loadModel(manifest.id);
        const rebuilt = this.sessions.get(manifest.id);
        if (rebuilt && rebuilt.kind === 'onnx' && rebuilt.backend === 'wasm') {
          return this.predictRows(manifest, rebuilt, inputRows);
        }
      }
      throw error;
    }
    const tensors: RawTensorLike[] = [];
    for (const key of Object.keys(results)) {
      const output = results[key] as { type: string; dims?: number[]; data?: unknown };
      if (output.type === 'float32') {
        tensors.push({
          shape: output.dims as number[],
          data: output.data as Float32Array,
        });
      }
    }
    return features.map((_, rowIndex) => interpretOutputs(manifest, tensors, rowIndex));
  }

  /* ---------------- evaluation ---------------- */

  async evaluateModel(modelId: string, limit?: number): Promise<EvaluationRun> {
    // WASM is single-threaded without cross-origin isolation; scoring an
    // entire 120-tree forest over ~900 rows takes minutes. Default to a
    // real sample instead — every summary is computed from the rows it
    // actually scored, and `rows` reports the true count.
    const DEFAULT_BROWSER_SAMPLE = 400;
    const sampleLimit = limit ?? DEFAULT_BROWSER_SAMPLE;
    const stored = await this.storedOrBuiltin(modelId);
    const session = await this.loadSessionIfAbsent(stored);
    const manifest = stored.manifest;
    const csvRef = manifest.dataset?.csv;
    if (!csvRef) {
      throw new RuntimeError('this model does not reference an evaluation dataset', this.id);
    }
    const response = await fetch(publicAsset(`data/${csvRef.file}`));
    if (!response.ok) {
      throw new RuntimeError(`dataset ${csvRef.file} is unavailable in the browser bundle`, this.id);
    }
    const text = await response.text();
    const parsed = parseCsv(text);

    // Mirror core::dataset::load_dataset: rename CSV headers through the
    // manifest's column_map (exact then case-insensitive) so cells are
    // addressed by canonical column names.
    const columnMap = csvRef.column_map ?? {};
    const canonicalFor = (header: string): string => {
      if (columnMap[header]) return columnMap[header];
      const found = Object.entries(columnMap).find(
        ([from]) => from.toLowerCase() === header.toLowerCase(),
      );
      return found ? found[1] : header;
    };
    const renamedRows = parsed.rows.map((row) => {
      const renamed: Record<string, string> = {};
      for (const [header, value] of Object.entries(row)) {
        renamed[canonicalFor(header)] = value;
      }
      return renamed;
    });

    const rows: EvaluationRow[] = [];
    let skipped = 0;
    const usable = renamedRows.slice(0, sampleLimit);
    for (const source of usable) {
      const inputs: Record<string, unknown> = {};
      let ok = true;
      for (const field of manifest.inputs) {
        // After renaming, inputs address their canonical column (the
        // column_map maps raw headers to input names).
        const column =
          Object.keys(source).find((key) => key.toLowerCase() === field.name.toLowerCase()) ??
          field.name;
        const cell = source[column];
        try {
          const value =
            field.kind === 'categorical'
              ? String(cell ?? '').trim().toLowerCase() || null
              : parseNumberCell(cell);
          const coerced = coerceInput(field, value);
          inputs[field.name] = coerced;
        } catch {
          ok = false;
          break;
        }
      }
      const targetColumn = csvRef.target_column ?? null;
      const target = targetColumn ? parseNumberCell(source[targetColumn]) : null;
      if (!ok) {
        skipped += 1;
        continue;
      }
      rows.push({ inputs, target });
    }
    if (rows.length === 0) {
      throw new RuntimeError(
        `no dataset rows could be preprocessed for this model (${skipped} skipped)`,
        this.id,
      );
    }

    const predictions = await this.predictRows(manifest, session, rows.map((row) => row.inputs));
    const scored: EvaluationRow[] = rows.map((row, index) => ({
      ...row,
      prediction: predictions[index].predicted_class ?? null,
      prediction_label: predictions[index].predicted_label ?? null,
      probabilities: predictions[index].probabilities ?? null,
      positive_probability: predictions[index].positive_probability ?? null,
    }));
    const summary = summarizeBinary(scored);
    return {
      model_id: modelId,
      rows: scored,
      summary,
      metrics_note: skipped > 0 ? `${skipped} dataset rows were skipped during preprocessing` : null,
    };
  }

  /* ---------------- import ---------------- */

  async importPreview(payload: ImportPayload): Promise<ImportPreview> {
    try {
      const text = new TextDecoder().decode(payload.manifest);
      const manifest = JSON.parse(text) as Manifest;
      validateManifestContract(manifest);
      const computed = await sha256(payload.artifact);
      const warnings: string[] = [];
      if (manifest.artifact?.sha256 && manifest.artifact.sha256 !== computed) {
        return {
          ok: false,
          error: `artifact integrity check failed: manifest expects ${manifest.artifact.sha256}, computed ${computed}`,
        };
      }
      if (!manifest.artifact?.sha256) {
        warnings.push('the manifest does not pin an integrity hash; the computed hash is recorded on install');
      }
      if (manifest.format === 'onnx') {
        // ONNX protobufs start with field 1 (ir_version): a leading 0x08
        // varint byte. (Mirrors the Rust sniffer in open-pmi-core.)
        const header = new Uint8Array(payload.artifact.slice(0, 4));
        if (header[0] !== 0x08) {
          warnings.push('the artifact does not look like an ONNX protobuf; the runtime may reject it');
        }
      }
      return {
        ok: true,
        manifest,
        warnings,
        computed_sha256: computed,
        artifact_size: payload.artifact.byteLength,
      };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  async importModel(payload: ImportPayload): Promise<ImportReport> {
    const preview = await this.importPreview(payload);
    if (!preview.ok || !preview.manifest) {
      throw new RuntimeError(preview.error ?? 'the model failed validation', this.id);
    }
    const manifest = preview.manifest;
    if (BUILTIN_MODELS.includes(manifest.id as (typeof BUILTIN_MODELS)[number])) {
      throw new RuntimeError(
        `'${manifest.id}' is a built-in model; imported models may not shadow it`,
        this.id,
      );
    }
    const existing = await idbGet<StoredModel>('models', manifest.id);
    const stored: StoredModel = {
      id: manifest.id,
      manifest: {
        ...manifest,
        artifact: {
          path: manifest.artifact?.path ?? 'model.onnx',
          sha256: manifest.artifact?.sha256 ?? preview.computed_sha256,
          size_bytes: payload.artifact.byteLength,
        },
      },
      artifact: toBytes(payload.artifact),
      origin: 'imported',
    };
    await idbPut('models', stored);
    this.sessions.delete(manifest.id);
    this.storedCache.delete(manifest.id);
    await this.recordExperimentForImport(manifest, preview.computed_sha256 ?? null);
    return {
      model_id: manifest.id,
      version: manifest.version,
      task: manifest.task.replace(/_/g, ' '),
      format: manifest.format === 'onnx' ? 'ONNX' : 'Polar LR (JSON weights)',
      artifact_sha256: preview.computed_sha256 ?? '',
      artifact_size: payload.artifact.byteLength,
      installed_dir: `indexeddb://models/${manifest.id}`,
      replaced_existing: Boolean(existing),
      warnings: preview.warnings ?? [],
    };
  }

  private async recordExperimentForImport(manifest: Manifest, hash: string | null): Promise<void> {
    const record: ExperimentRecord = {
      id: `import-${Date.now().toString(36)}`,
      model_id: manifest.id,
      model_name: manifest.name,
      model_version: manifest.version,
      started_at: nowIso(),
      ended_at: nowIso(),
      duration_ms: 0,
      status: 'succeeded',
      environment: 'browser-import',
      environment_details: { mechanism: 'IndexedDB install after contract validation' },
      dataset: (manifest.dataset as unknown as Record<string, unknown>) ?? null,
      config: (manifest.training as unknown as Record<string, unknown>) ?? null,
      random_seed: null,
      metrics: (manifest.metrics as unknown as Record<string, unknown>) ?? null,
      artifact_hash: hash,
      lineage: [
        { kind: 'training_run', id: `train:${manifest.id}`, label: `Original training — ${manifest.author ?? 'external'}`, parents: [] },
        { kind: 'artifact', id: `artifact:${manifest.id}`, label: `${manifest.format === 'onnx' ? 'ONNX' : 'Polar LR'} artifact`, parents: [`train:${manifest.id}`] },
        { kind: 'evaluation', id: `eval:${manifest.id}`, label: 'Recorded metrics', parents: [`artifact:${manifest.id}`] },
        { kind: 'registration', id: `registry:${manifest.id}`, label: 'Imported into the browser catalog', parents: [`eval:${manifest.id}`] },
      ],
      log_tail: null,
      error: null,
    };
    void record;
    // Persisted via appendExperiment below to keep one storage path.
    await this.appendExperiment(record);
  }

  /* ---------------- training ---------------- */

  async startTraining(spec: import('../types').TrainingSpec): Promise<string> {
    if (typeof Worker === 'undefined') {
      throw new RuntimeError('Web Workers are unavailable in this browser', this.id);
    }
    const jobId = `browser-${Date.now().toString(36)}`;
    const job: TrainingJob = {
      id: jobId,
      model_id: spec.model_id,
      script: spec.script,
      status: 'running',
      started_at: nowIso(),
      log_tail: [],
    };
    this.jobs.set(jobId, job);
    this.jobOrder.push(jobId);

    // The browser trainer trains logistic regression on the named dataset.
    const datasetFile = spec.dataset;
    const response = await fetch(publicAsset(`data/${datasetFile}`));
    if (!response.ok) {
      job.status = 'failed';
      job.error = `dataset ${datasetFile} is unavailable`;
      this.emit({ type: 'update', job_id: jobId, model_id: spec.model_id, status: 'failed' });
      throw new RuntimeError(job.error, this.id);
    }
    const text = await response.text();
    const parsed = parseCsv(text);
    const numericColumns = parsed.columns.filter((column) =>
      parsed.rows.slice(0, 40).every((row) => parseNumberCell(row[column]) !== null),
    );
    const targetColumn =
      parsed.columns.find((column) => ['survived', 'outcome', 'target', 'label'].includes(column.toLowerCase())) ??
      numericColumns[numericColumns.length - 1];
    const featureColumns = numericColumns.filter((column) => column !== targetColumn);
    if (featureColumns.length === 0) {
      // The job is already registered above — fail it honestly instead
      // of throwing with a ghost "running" entry in the history.
      job.status = 'failed';
      job.error = 'the dataset has no numeric feature columns for the browser trainer';
      job.ended_at = nowIso();
      this.emit({ type: 'update', job_id: jobId, model_id: spec.model_id, status: 'failed' });
      throw new RuntimeError(job.error, this.id);
    }

    // Terminating the previous worker would orphan any still-running job —
    // mark those jobs cancelled before their worker dies.
    for (const pendingId of this.jobOrder) {
      const pending = this.jobs.get(pendingId);
      if (pending && (pending.status === 'running' || pending.status === 'queued')) {
        pending.status = 'failed';
        pending.error = 'cancelled by a newer training job';
        pending.ended_at = nowIso();
        this.emit({ type: 'update', job_id: pending.id, model_id: pending.model_id, status: 'failed' });
      }
    }
    this.worker?.terminate();
    this.worker = new Worker(
      new URL('../workers/logistic.worker.ts', import.meta.url),
      { type: 'module' },
    );
    const worker = this.worker;
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown>;
      if (data.type === 'progress') {
        job.progress_percent = data.percent as number;
        job.progress_step = data.step as string;
        job.log_tail.push(`${data.step}: ${data.detail ?? ''}`.trim());
        this.emit({
          type: 'progress',
          job_id: jobId,
          model_id: spec.model_id,
          percent: data.percent as number,
          step: data.step as string,
        });
      } else if (data.type === 'done') {
        worker.terminate();
        this.worker = null;
        void this.registerTrainedModel(spec, data, job);
      } else if (data.type === 'error') {
        worker.terminate();
        this.worker = null;
        job.status = 'failed';
        job.error = String(data.message);
        job.ended_at = nowIso();
        this.emit({ type: 'update', job_id: jobId, model_id: spec.model_id, status: 'failed' });
      }
    };
    worker.onerror = (event) => {
      job.status = 'failed';
      job.error = event.message;
      job.ended_at = nowIso();
      this.emit({ type: 'update', job_id: jobId, model_id: spec.model_id, status: 'failed' });
    };

    worker.postMessage({
      type: 'train',
      dataset: { columns: parsed.columns, rows: parsed.rows },
      targetColumn,
      featureColumns,
    });
    job.progress_step = 'starting';
    this.emit({ type: 'update', job_id: jobId, model_id: spec.model_id, status: 'running' });
    return jobId;
  }

  private async registerTrainedModel(
    spec: import('../types').TrainingSpec,
    data: Record<string, unknown>,
    job: TrainingJob,
  ): Promise<void> {
    const weights = data.weights as {
      featureNames: string[];
      weights: number[];
      bias: number;
      scaler: { mean: number[]; std: number[] };
    };
    const metrics = data.metrics as Record<string, number> & { confusion_matrix: number[][] };
    const modelId = `lr-${spec.model_id}`;
    const artifactText = JSON.stringify(weights);

    const manifest: Manifest = {
      schema_version: 1,
      id: modelId,
      name: `Logistic regression — ${spec.model_id}`,
      description:
        'Trained inside the browser with batch gradient descent on numeric dataset columns. ' +
        'A genuine in-browser model, not a scikit-learn artifact.',
      version: `1.0.${Math.floor(Date.now() / 1000) % 100000}`,
      author: 'Polar Observatory in-browser trainer',
      framework: { name: 'polar-lr', version: '1' },
      format: 'polar-lr-json',
      task: 'binary_classification',
      tags: ['classification', 'browser-trained', 'logistic-regression'],
      dataset: {
        id: spec.model_id,
        name: spec.dataset,
        source: 'Bundled dataset',
        samples: Number(data.trainRows ?? 0) + Number(data.holdoutRows ?? 0),
        target: spec.model_id === 'titanic' ? 'survived' : 'Outcome',
        description: 'Numeric columns only; the browser trainer standardizes on the train split.',
        csv: null,
      },
      inputs: weights.featureNames.map((name) => {
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        return {
          name: slug,
          label: name,
          kind: 'float',
          required: true,
          min: null,
          max: null,
          options: [],
          default: null,
        };
      }),
      features: weights.featureNames.map((name, index) => ({
        name,
        source: name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
        fill: null,
        encoding: 'identity',
        scale: null,
      })),
      outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
      metrics: metrics as unknown as Record<string, unknown>,
      training: {
        algorithm: 'logistic regression (batch gradient descent)',
        iterations: Number(data.iterations ?? 0),
        learning_rate: 0.5,
        l2: 0.001,
        random_seed: 42,
        holdout: 0.2,
        train_rows: Number(data.trainRows ?? 0),
        holdout_rows: Number(data.holdoutRows ?? 0),
      },
      artifact: {
        path: 'model.json',
        sha256: null,
        size_bytes: artifactText.length,
      },
      class_labels: {
        map: { 0: spec.model_id === 'titanic' ? 'Did not survive' : 'No diabetes', 1: spec.model_id === 'titanic' ? 'Survived' : 'Diabetes' },
        positive: spec.model_id === 'titanic' ? 'Survived' : 'Diabetes',
        negative: spec.model_id === 'titanic' ? 'Did not survive' : 'No diabetes',
      },
      limitations:
        'Trained only on numeric columns with a linear model inside the browser; quality is deliberately modest and documented honestly.',
      disclaimer: null,
      training_date: nowIso(),
    };

    const stored: StoredModel = {
      id: modelId,
      manifest,
      artifact: toBytes(new TextEncoder().encode(artifactText)),
      origin: 'trained-in-browser',
    };
    await idbPut('models', stored);
    this.sessions.delete(modelId);
    this.storedCache.delete(modelId);
    this.jsepRejected.delete(modelId);

    job.status = 'succeeded';
    job.progress_percent = 100;
    job.ended_at = nowIso();
    this.emit({ type: 'update', job_id: job.id, model_id: spec.model_id, status: 'succeeded' });

    const record: ExperimentRecord = {
      id: `run-${Date.now().toString(36)}`,
      model_id: modelId,
      model_name: manifest.name,
      model_version: manifest.version,
      started_at: job.started_at ?? nowIso(),
      ended_at: nowIso(),
      duration_ms: 0,
      status: 'succeeded',
      environment: 'browser-worker',
      environment_details: {
        algorithm: 'logistic-regression',
        iterations: Number(data.iterations ?? 0),
        skipped_rows: Number(data.skipped ?? 0),
      },
      dataset: { id: spec.model_id, name: spec.dataset, samples: manifest.dataset?.samples ?? null },
      config: manifest.training as unknown as Record<string, unknown>,
      random_seed: 42,
      metrics: metrics as unknown as Record<string, unknown>,
      artifact_hash: await sha256(new Uint8Array(stored.artifact)),
      lineage: [
        { kind: 'dataset', id: `dataset:${spec.model_id}`, label: spec.dataset, parents: [] },
        { kind: 'preprocessing', id: `prep:${modelId}`, label: 'Standardization (train split only)', parents: [`dataset:${spec.model_id}`] },
        { kind: 'training_run', id: `train:${modelId}`, label: 'In-browser gradient descent', parents: [`prep:${modelId}`] },
        { kind: 'artifact', id: `artifact:${modelId}`, label: 'Polar LR JSON weights', parents: [`train:${modelId}`] },
        { kind: 'evaluation', id: `eval:${modelId}`, label: 'Hold-out evaluation', parents: [`artifact:${modelId}`] },
        { kind: 'registration', id: `registry:${modelId}`, label: 'Registered in the browser catalog', parents: [`eval:${modelId}`] },
      ],
      log_tail: job.log_tail.join('\n'),
      error: null,
    };
    await this.appendExperiment(record);
  }

  async cancelTraining(jobId: string): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (!job) return false;
    if (job.status !== 'running' && job.status !== 'queued') return false;
    this.worker?.terminate();
    this.worker = null;
    job.status = 'cancelled';
    job.ended_at = nowIso();
    this.emit({ type: 'update', job_id: jobId, model_id: job.model_id, status: 'cancelled' });
    return true;
  }

  async listTraining(): Promise<TrainingJob[]> {
    return this.jobOrder.map((id) => this.jobs.get(id)).filter(Boolean) as TrainingJob[];
  }

  async clearFinishedTraining(): Promise<void> {
    this.jobOrder = this.jobOrder.filter((id) => {
      const job = this.jobs.get(id);
      return job?.status === 'running' || job?.status === 'queued';
    });
    for (const [id, job] of this.jobs) {
      if (job.status !== 'running' && job.status !== 'queued') {
        this.jobs.delete(id);
      }
    }
  }

  private emit(event: TrainingEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }

  onTrainingEvent(listener: (event: TrainingEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /* ---------------- experiments ---------------- */

  private async appendExperiment(record: ExperimentRecord): Promise<void> {
    const existing = this.readExperiments();
    existing.unshift(record);
    // Keep the last 200 records in the browser; the desktop store is unbounded.
    const trimmed = existing.slice(0, 200);
    localStorage.setItem(EXPERIMENTS_KEY, JSON.stringify(trimmed));
  }

  private readExperiments(): ExperimentRecord[] {
    try {
      const raw = localStorage.getItem(EXPERIMENTS_KEY);
      return raw ? (JSON.parse(raw) as ExperimentRecord[]) : [];
    } catch {
      return [];
    }
  }

  async experiments(): Promise<ExperimentRecord[]> {
    return this.readExperiments();
  }

  /* ---------------- diagnostics ---------------- */

  async diagnostics(): Promise<DiagnosticsReport | null> {
    const registry = await this.registry();
    const loaded = registry.filter((entry) => this.sessions.has(entry.manifest.id)).length;
    let storageBytes: number | null = null;
    let storageQuota: number | null = null;
    try {
      const estimate = await navigator.storage?.estimate?.();
      storageBytes = estimate?.usage ?? null;
      storageQuota = estimate?.quota ?? null;
    } catch {
      // Not measurable in this context; reported as unknown.
    }
    const wasmThreads = (() => {
      try {
        return typeof SharedArrayBuffer !== 'undefined';
      } catch {
        return false;
      }
    })();

    const report: DiagnosticsReport = {
      app_version: versionInfo.version,
      app_identifier: 'web.open-pmi.polar',
      runtime: 'browser',
      platform: typeof navigator !== 'undefined' ? navigator.platform || 'unknown' : 'unknown',
      arch: 'wasm',
      onnx_runtime: {
        // Honest availability: a session was already created, or the ORT
        // module actually imports here (this is the diagnostics page —
        // the one place a deliberate load probe is appropriate).
        available:
          this.ortWasmModule !== null ||
          this.ortWebgpuModule !== null ||
          (await this.ort().then(() => true).catch(() => false)),
        status: this.webgpu
          ? this.webgpuRejection
            ? 'onnxruntime-web ready (WebGPU device; models needing ai.onnx.ml operators run on the WASM build)'
            : 'onnxruntime-web ready (WebGPU-capable device)'
          : 'onnxruntime-web ready (WASM)',
        resident_sessions: loaded,
        loaded_models: [...this.sessions.keys()],
        webgpu: this.webgpu ?? false,
        // The recorded reason a model could not be hosted on the WebGPU
        // build — reported verbatim so the original compatibility failure
        // is never swallowed by the successful WASM fallback.
        webgpu_rejection: this.webgpuRejection,
        wasm_shared_array_buffer: wasmThreads,
      },
      python: { available: false, note: 'the browser cannot run the scikit-learn pipeline; training uses the built-in worker' },
      training: {
        python_available: false,
        queued_or_running: [...this.jobs.values()].filter((job) => job.status === 'running' || job.status === 'queued').length,
        browser_training: typeof Worker !== 'undefined',
      },
      models: {
        registered: registry.length,
        loaded,
        artifacts_bytes: registry.reduce((total, entry) => total + (entry.artifact_size ?? 0), 0),
      },
      storage: {
        usage_bytes: storageBytes,
        quota_bytes: storageQuota,
        mechanism: 'IndexedDB (models) + localStorage (experiments, settings)',
      },
      datasets: await Promise.all(
        ['titanic.csv', 'diabetes.csv', 'iris-setosa.csv', 'wine-class.csv'].map(async (name) => {
          try {
            const response = await fetch(publicAsset(`data/${name}`), { method: 'HEAD' });
            return { name, available: response.ok, bytes: Number(response.headers.get('content-length') ?? 0) || null };
          } catch {
            return { name, available: false, bytes: null };
          }
        }),
      ),
      warnings: [],
    };
    return report;
  }

  /* ---------------- updates ---------------- */

  // The web build has no release channels — the PWA shell update flow
  // below is the whole story; the channel argument is ignored.
  async checkApplicationUpdate(_channel?: UpdateChannel): Promise<UpdateCheckResult> {
    try {
      const response = await fetch(publicAsset('build-info.json'), { cache: 'no-store' });
      if (!response.ok) return { available: false };
      const info = (await response.json()) as { version: string; built_at: string };
      const registered = await navigator.serviceWorker?.getRegistration();
      if (!registered) return { available: false, version: info.version };
      await registered.update();
      const waiting = registered.waiting;
      if (waiting) {
        return {
          available: true,
          version: info.version,
          notes: `A new application shell (${info.version}) is cached and ready to activate.`,
        };
      }
      return { available: false, version: info.version };
    } catch (error) {
      return { available: false, error: String(error) };
    }
  }

  async installApplicationUpdate(
    onProgress?: (fraction: number) => void,
    _channel?: UpdateChannel,
  ): Promise<boolean> {
    const registered = await navigator.serviceWorker?.getRegistration();
    const waiting = registered?.waiting;
    if (!waiting) return false;
    onProgress?.(1);
    waiting.postMessage({ type: 'SKIP_WAITING' });
    return true;
  }

  async restartApplication(): Promise<boolean> {
    window.location.reload();
    return true;
  }

  /* ---------------- datasets ---------------- */

  async readDataset(name: string): Promise<string> {
    const allowed = ['titanic.csv', 'diabetes.csv', 'iris-setosa.csv', 'wine-class.csv'];
    if (!allowed.includes(name)) {
      throw new RuntimeError(`dataset '${name}' is not bundled; available: ${allowed.join(', ')}`, this.id);
    }
    const response = await fetch(publicAsset(`data/${name}`));
    if (!response.ok) {
      throw new RuntimeError(`dataset ${name} is unavailable`, this.id);
    }
    return response.text();
  }
}

/* ------------------------------------------------------------------ */
/* Manifest validation (contract twin, used by import)                 */
/* ------------------------------------------------------------------ */

export function validateManifestContract(manifest: Manifest): void {
  const problems: string[] = [];
  if (manifest.schema_version !== 1) {
    problems.push(`schema_version must be 1, got ${String(manifest.schema_version)}`);
  }
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(manifest.id ?? '')) {
    problems.push(`id must be a lowercase [a-z0-9-] slug, got '${manifest.id}'`);
  }
  if (!String(manifest.name ?? '').trim()) problems.push('name must not be empty');
  if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(String(manifest.version ?? ''))) {
    problems.push(`version '${String(manifest.version)}' is not semver-like`);
  }
  if (!['onnx', 'polar-lr-json'].includes(manifest.format)) problems.push(`unsupported format '${manifest.format}'`);
  if (!['binary_classification', 'multiclass_classification', 'regression'].includes(manifest.task)) {
    problems.push(`unsupported task '${manifest.task}'`);
  }
  if (!manifest.inputs?.length) problems.push('inputs must not be empty');
  if (!manifest.features?.length) problems.push('features must not be empty');
  for (const field of manifest.inputs ?? []) {
    if (field.kind === 'categorical' && !(field.options ?? []).length) {
      problems.push(`categorical input '${field.name}' lists no options`);
    }
  }
  const inputNames = new Set((manifest.inputs ?? []).map((field) => field.name));
  for (const feature of manifest.features ?? []) {
    if (!inputNames.has(feature.source)) {
      problems.push(`feature '${feature.name}' references unknown input '${feature.source}'`);
    }
  }
  if (manifest.format === 'onnx' && !manifest.artifact?.sha256) {
    problems.push('onnx manifests must pin the artifact sha256');
  }
  if (problems.length > 0) {
    throw new ContractError(problems.join('; '));
  }
}

function placeholderManifest(id: string): Manifest {
  return {
    schema_version: 1,
    id,
    name: id,
    description: '',
    version: '0.0.0',
    author: null,
    framework: null,
    format: 'onnx',
    task: 'binary_classification',
    tags: [],
    dataset: null,
    inputs: [],
    features: [],
    outputs: { kind: 'binary_probability', positive_index: 1, threshold: 0.5 },
    metrics: null,
    training: null,
    artifact: null,
    class_labels: {},
    limitations: null,
    disclaimer: null,
    training_date: null,
  };
}
