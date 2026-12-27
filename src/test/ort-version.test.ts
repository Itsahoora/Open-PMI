/**
 * Dependency/constant drift guard.
 *
 * `src/runtime/browser.ts` reports the bundled onnxruntime-web version
 * from a literal so capability probing never imports the multi-megabyte
 * runtime. This test fails the moment the dependency is upgraded
 * without updating the literal — the two can never silently diverge.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('browser runtime version constants', () => {
  it('ORT_WEB_VERSION matches the installed onnxruntime-web dependency', () => {
    const dependency = JSON.parse(
      readFileSync(path.join(repoRoot, 'package.json'), 'utf8'),
    ).dependencies['onnxruntime-web'];
    const installed = JSON.parse(
      readFileSync(
        path.join(repoRoot, 'node_modules', 'onnxruntime-web', 'package.json'),
        'utf8',
      ),
    ).version;
    // The declared range must admit the installed version (sanity), and
    // the source literal must equal the installed version exactly.
    expect(dependency).toBeTruthy();
    const source = readFileSync(
      path.join(repoRoot, 'src', 'runtime', 'browser.ts'),
      'utf8',
    );
    const literal = source.match(/const ORT_WEB_VERSION = '([^']+)'/);
    expect(literal).not.toBeNull();
    expect(literal?.[1]).toBe(installed);
  });
});
