#!/usr/bin/env node
/** Emulates the GitHub Pages deployment: serves dist/ under the
 * /Open-PMI/ path prefix exactly as itsahoora.github.io/Open-PMI/ does,
 * including the SPA fallback to index.html. Usage:
 *   node scripts/serve-pages.mjs [port]
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const BASE = '/Open-PMI/';
const port = Number(process.argv[2] ?? 4180);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.csv': 'text/csv',
};

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://localhost:${port}`);
  let pathname = decodeURIComponent(url.pathname);
  if (!pathname.startsWith(BASE)) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('outside the deployed base path');
    return;
  }
  const relative = pathname.slice(BASE.length);
  let filePath = path.join(dist, relative);
  try {
    const bytes = await readFile(filePath);
    const type = MIME[path.extname(filePath)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
    response.end(bytes);
  } catch {
    // SPA fallback: hash routing means every path is the shell.
    const shell = await readFile(path.join(dist, 'index.html'));
    response.writeHead(200, { 'content-type': MIME['.html'] });
    response.end(shell);
  }
}).listen(port, () => console.log(`pages emulation on http://localhost:${port}${BASE}`));
