import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { visualizer } from 'rollup-plugin-visualizer';
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { version } from './package.json';

/**
 * PWA shell generation: after the bundle is written, emit
 *  - dist/sw.js           — a versioned service worker that precaches the
 *                           whole application shell and cleans old caches,
 *  - dist/build-info.json — version + content hash + build timestamp.
 *
 * The hash changes with any asset change, so deployed updates are
 * detectable even when the semver number does not move.
 */
function pwaShellPlugin(baseUrl: string) {
  return {
    name: 'polar-pwa-shell',
    apply: 'build' as const,
    closeBundle() {
      const dist = path.resolve(__dirname, 'dist');
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = path.join(dir, name);
          if (statSync(full).isDirectory()) {
            walk(full);
          } else {
            files.push(path.posix.join(path.relative(dist, full).split(path.sep).join('/')));
          }
        }
      };
      walk(dist);

      const hashable = files
        .filter((file) => file !== 'sw.js' && file !== 'build-info.json')
        .sort();
      const hash = createHash('sha256');
      for (const file of hashable) {
        hash.update(file);
        hash.update(readFileSync(path.join(dist, file)));
      }
      const contentHash = hash.digest('hex').slice(0, 16);
      const builtAt = new Date().toISOString();

      writeFileSync(
        path.join(dist, 'build-info.json'),
        JSON.stringify({ version, hash: contentHash, built_at: builtAt }, null, 2),
      );

      const precache = JSON.stringify(
        files
          // Large artifacts (ONNX models, ORT WASM binaries, ~30MB) are NOT
          // precached — the shell stays light. The fetch handler caches
          // them on first use, so offline access works after the first run.
          .filter((file) => {
            if (file.endsWith('.wasm') || file.endsWith('.onnx')) return false;
            if (file.startsWith('data/') || file.startsWith('models/') || file.startsWith('ort/')) return false;
            try {
              return statSync(path.join(dist, file)).size < 4 * 1024 * 1024;
            } catch {
              return false;
            }
          })
          .map((file) => `${baseUrl}${file}`),
      );
      const sw = `/*
 * Open-PMI Polar Observatory — generated service worker.
 * Version: ${version} (${contentHash})
 *
 * Strategy:
 *  - install: precache the entire hashed application shell,
 *  - activate: delete every cache from older versions,
 *  - fetch: cache-first for same-origin assets, network-first for
 *    navigations (falling back to the cached shell for offline),
 *  - message: 'SKIP_WAITING' activates the new shell on user request.
 */
const VERSION = '${version}-${contentHash}';
const CACHE = \`open-pmi-shell-\${VERSION}\`;
const BASE = '${baseUrl}';
const PRECACHE = ${precache};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.allSettled(PRECACHE.map((url) => cache.add(url)))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(BASE + 'data/') || url.pathname.startsWith(BASE + 'models/') || url.pathname.startsWith(BASE + 'ort/') || url.pathname.includes('.wasm')) {
    // Large artifacts: cache-first, stale-while-revalidate in the background.
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const fetchPromise = fetch(request).then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        }).catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const cache = caches.open(CACHE).then((cache) => {
            cache.put(BASE + 'index.html', response.clone());
            return response;
          });
          return cache;
        })
        .catch(() => caches.match(BASE + 'index.html'))
    );
    return;
  }
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
`;
      writeFileSync(path.join(dist, 'sw.js'), sw);
      // The ORT bundle emits its wasm next to the emitted JS even though
      // the runtime fetches from /ort/ — drop the duplicate to keep the
      // deployed footprint honest.
      const emittedWasm = path.join(dist, 'assets', 'wasm');
      if (existsSync(emittedWasm)) {
        rmSync(emittedWasm, { recursive: true, force: true });
      }
      mkdirSync(path.resolve(__dirname, '.polar-meta'), { recursive: true });
      writeFileSync(
        path.resolve(__dirname, '.polar-meta', 'build-info.json'),
        JSON.stringify({ version, hash: contentHash, built_at: builtAt }, null, 2),
      );
      console.log(`pwa-shell: ${files.length} files precached as open-pmi-shell-${version}-${contentHash}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const configuredBase = process.env.POLAR_BASE_PATH ?? '/';
  const baseUrl = `/${configuredBase.split('/').filter(Boolean).join('/')}${configuredBase === '/' ? '' : '/'}`;
  return {
  base: baseUrl,
  plugins: [
    react(),
    pwaShellPlugin(baseUrl),
    mode === 'analyze' &&
      visualizer({
        filename: 'dist/stats.html',
        open: true,
        gzipSize: true,
        brotliSize: true,
      }),
  ].filter(Boolean),
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_HASH__: JSON.stringify(process.env.POLAR_BUILD_HASH ?? 'dev'),
    __APP_BUILT_AT__: JSON.stringify(new Date().toISOString()),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: mode !== 'production',
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: mode === 'production',
        drop_debugger: mode === 'production',
        pure_funcs: mode === 'production' ? ['console.log', 'console.info', 'console.debug'] : [],
      },
      format: {
        comments: false,
      },
    },
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-ui': ['lucide-react', 'clsx', 'tailwind-merge'],
          'vendor-charts': ['recharts'],
          'vendor-tauri': ['@tauri-apps/api'],
        },
        chunkFileNames: 'assets/js/[name]-[hash].js',
        entryFileNames: 'assets/js/[name]-[hash].js',
        assetFileNames: (assetInfo) => {
          const info = (assetInfo.names?.[0] ?? assetInfo.name ?? '').split('.');
          const ext = info[info.length - 1];
          if (/\.(png|jpe?g|gif|svg|webp|avif|ico)$/.test(assetInfo.names?.[0] ?? '')) {
            return `assets/images/[name]-[hash].${ext}`;
          }
          if (/\.(woff2?|ttf|eot)$/.test(assetInfo.names?.[0] ?? '')) {
            return `assets/fonts/[name]-[hash].${ext}`;
          }
          if (/\.css$/.test(assetInfo.names?.[0] ?? '')) {
            return `assets/css/[name]-[hash].css`;
          }
          return `assets/[ext]/[name]-[hash].${ext}`;
        },
      },
    },
    chunkSizeWarningLimit: 900,
    cssCodeSplit: true,
    reportCompressedSize: true,
  },
    server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    fs: {
      allow: ['..'],
    },
    watch: {
      ignored: ['**/src-tauri/target/**'],
    },
  },
  esbuild: {
    logOverride: { 'this-is-undefined-in-esm': 'silent' },
  },
  };
});
