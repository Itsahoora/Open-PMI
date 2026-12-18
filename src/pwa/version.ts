/**
 * Build identity of this shell. `__APP_VERSION__`, `__APP_HASH__` and
 * `__APP_BUILT_AT__` are injected at build time (see vite.config.ts).
 * In `vite dev` the values fall back to the package version.
 */

declare global {
  // eslint-disable-next-line no-var
  var __APP_VERSION__: string | undefined;
  // eslint-disable-next-line no-var
  var __APP_HASH__: string | undefined;
  // eslint-disable-next-line no-var
  var __APP_BUILT_AT__: string | undefined;
}

export const versionInfo = {
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0-dev',
  hash: typeof __APP_HASH__ !== 'undefined' ? __APP_HASH__ : 'dev',
  builtAt: typeof __APP_BUILT_AT__ !== 'undefined' ? __APP_BUILT_AT__ : '',
};

export const appVersion = versionInfo.version;
