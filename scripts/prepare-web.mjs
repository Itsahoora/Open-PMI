/**
 * Prepare the browser bundle:
 *  1. copy the ONNX Runtime Web WASM binaries from node_modules into
 *     public/ort (not committed; regenerated like the native runtime),
 *  2. mirror trained baseline models from src-tauri/models into
 *     public/models so the browser registry has real artifacts.
 *
 * Run automatically by `npm run build` (prebuild) and safe to re-run.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function ensureDirectory(path) {
  mkdirSync(path, { recursive: true });
}

function copyOrt() {
  const source = join(root, 'node_modules', 'onnxruntime-web', 'dist');
  if (!existsSync(source)) {
    console.warn('onnxruntime-web is not installed; skipping public/ort.');
    return;
  }
  const target = join(root, 'public', 'ort');
  ensureDirectory(target);
  // Exactly the four files the runtime references: the WebGPU-capable
  // JSEP build plus the plain WASM fallback.
  const files = [
    'ort-wasm-simd-threaded.jsep.mjs',
    'ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm',
  ].filter((file) => existsSync(join(source, file)));
  if (files.length === 0) {
    // A silent zero-file copy would let the cleanup below empty
    // public/ort and ship a build with no WASM runtime at all.
    throw new Error(
      'onnxruntime-web is installed but none of the expected WASM files ' +
        'were found in its dist directory — the package layout must have ' +
        'changed; refusing to ship a browser bundle without a runtime.',
    );
  }
  for (const stale of readdirSync(target)) {
    if (/^ort-wasm.*\.(mjs|wasm|js|map)$/.test(stale) && !files.includes(stale)) {
      rmSync(join(target, stale));
    }
  }
  for (const file of files) {
    copyFileSync(join(source, file), join(target, file));
  }
  console.log(`public/ort: copied ${files.length} runtime file(s).`);
}

function copyModels() {
  const source = join(root, 'src-tauri', 'models');
  const target = join(root, 'public', 'models');
  if (!existsSync(source)) return;
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const modelSource = join(source, entry.name);
    const manifest = join(modelSource, 'manifest.json');
    const artifact = join(modelSource, 'model.onnx');
    if (!existsSync(manifest) || !existsSync(artifact)) {
      console.warn(
        `public/models: '${entry.name}' has no trained artifacts; run npm run train:all (titanic/diabetes directly, iris-setosa/wine-class via train:extras).`,
      );
      continue;
    }
    const modelTarget = join(target, entry.name);
    ensureDirectory(modelTarget);
    copyFileSync(manifest, join(modelTarget, 'manifest.json'));
    copyFileSync(artifact, join(modelTarget, 'model.onnx'));
    console.log(`public/models: mirrored ${entry.name}.`);
  }
}

copyOrt();
copyModels();
