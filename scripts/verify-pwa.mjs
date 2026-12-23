#!/usr/bin/env node
/**
 * PWA asset pipeline verification — run against a built `dist/`.
 *
 * Guards the GitHub Pages deployment contract (base path /Open-PMI/):
 *   1. manifest.webmanifest exists and every icon src is RELATIVE
 *      (absolute "/icons/..." paths 404 under a project sub-path — the
 *      exact regression that produced `icons/pwa-192.png 404` in the
 *      deployed site's console).
 *   2. Every icon file exists at the manifest-relative location in dist
 *      and is a real PNG whose pixel dimensions match the declared sizes.
 *   3. start_url / scope / id are deployment-relative.
 *   4. sw.js exists and was generated with the same base.
 *
 * Usage: node scripts/verify-pwa.mjs [distDir]
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const distDir = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const failures = [];
const ok = (message) => console.log(`  ok  ${message}`);
const fail = (message) => {
  failures.push(message);
  console.error(` FAIL ${message}`);
};

const manifestPath = path.join(distDir, 'manifest.webmanifest');
console.log(`PWA verification against ${distDir}`);

if (!existsSync(manifestPath)) {
  fail('dist/manifest.webmanifest is missing');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
ok(`manifest parsed (${manifest.name ?? 'unnamed'})`);

/* --- 1. relative icon paths ------------------------------------ */
if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
  fail('manifest declares no icons (removing icons to suppress warnings is not a fix)');
} else {
  for (const icon of manifest.icons) {
    if (typeof icon.src !== 'string' || icon.src.startsWith('/')) {
      fail(`icon src "${icon.src}" is absolute — it must be manifest-relative so it resolves under the /Open-PMI/ deployment base`);
      continue;
    }
    if (/^[a-z]+:\/\//i.test(icon.src)) {
      fail(`icon src "${icon.src}" is a remote URL; PWA icons must ship with the app`);
      continue;
    }
    const resolved = path.join(distDir, icon.src);
    if (!existsSync(resolved) || !statSync(resolved).isFile()) {
      fail(`icon "${icon.src}" does not exist in dist (would 404 at the deployed base path)`);
      continue;
    }
    ok(`icon ${icon.src} present in dist`);

    /* PNG header check: dimensions must match the declared size. */
    const bytes = readFileSync(resolved);
    const isPng =
      bytes.length > 24 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if ((icon.type ?? 'image/png') === 'image/png') {
      if (!isPng) {
        fail(`icon "${icon.src}" is not a PNG (magic bytes)`);
        continue;
      }
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      const declared = String(icon.sizes ?? '').match(/^(\d+)x(\d+)$/);
      if (!declared) {
        fail(`icon "${icon.src}" declares unparseable sizes "${icon.sizes}"`);
      } else if (width !== Number(declared[1]) || height !== Number(declared[2])) {
        fail(`icon "${icon.src}" is ${width}x${height} but declares ${icon.sizes}`);
      } else {
        ok(`icon ${icon.src} is a valid ${width}x${height} PNG`);
      }
    }
  }
}

/* --- 2. deployment-relative identity fields -------------------- */
for (const field of ['start_url', 'scope', 'id']) {
  const value = manifest[field];
  if (typeof value !== 'string' || value.startsWith('/') || /^[a-z]+:\/\//i.test(value)) {
    fail(`manifest "${field}" ("${value}") must be deployment-relative (starts with "./")`);
  } else {
    ok(`manifest ${field} = ${value}`);
  }
}

/* --- 3. service worker ----------------------------------------- */
const swPath = path.join(distDir, 'sw.js');
if (!existsSync(swPath)) {
  fail('dist/sw.js is missing — the PWA shell was not generated');
} else {
  const sw = readFileSync(swPath, 'utf8');
  if (!sw.includes('open-pmi-shell-')) {
    fail('sw.js does not reference the versioned open-pmi-shell cache');
  } else {
    ok('sw.js generated with the versioned shell cache');
  }
  const baseMatch = sw.match(/const BASE = '([^']*)';/);
  if (!baseMatch) {
    fail('sw.js does not bake a BASE constant');
  } else {
    ok(`sw.js BASE = "${baseMatch[1]}"`);
  }
}

/* --- 4. shortcuts stay in scope -------------------------------- */
for (const shortcut of manifest.shortcuts ?? []) {
  if (typeof shortcut.url === 'string' && shortcut.url.startsWith('/')) {
    fail(`shortcut "${shortcut.name}" url "${shortcut.url}" is absolute — must be relative`);
  } else {
    ok(`shortcut "${shortcut.name}" → ${shortcut.url}`);
  }
}

if (failures.length > 0) {
  console.error(`\nPWA verification FAILED (${failures.length} problem${failures.length === 1 ? '' : 's'})`);
  process.exit(1);
}
console.log('\nPWA verification passed');
